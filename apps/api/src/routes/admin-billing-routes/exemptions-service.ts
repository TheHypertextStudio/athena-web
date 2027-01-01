/**
 * `@docket/api` — complimentary Docket Pro exemption grant and revocation workflows.
 *
 * Enforces eligibility against local entitlements and live Stripe subscriptions, records
 * provider eligibility checks, runs the transactional entitlement grant/revocation, and
 * dispatches essential billing notices. Imports only `shared.ts` within this directory.
 */
import { PRODUCT_KEYS, type Subscription } from '@docket/billing/contracts';
import {
  billingExemption,
  billingProviderSync,
  db,
  organizationBillingAccount,
  organizationProductEntitlement,
} from '@docket/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { getContainer } from '../../container';
import { ConflictError, NotFoundError } from '../../error';
import { sqlErrorSummary } from '../../lib/sql-state';
import { dispatchEssentialBillingNotice } from '../../services/billing-notifications';
import {
  loadSingleCurrentSubscription,
  ProviderSubscriptionReadError,
} from '../../services/billing-provider-state';
import { audit } from '../admin-serializers';

import { isUniqueViolation } from './shared';

/** Row type for `billing_exemption` records. */
export type BillingExemptionRow = typeof billingExemption.$inferSelect;

/** Reject granting complimentary access while the local entitlement mirror shows active Stripe access. */
async function assertNoActiveStripeEntitlement(organizationId: string): Promise<void> {
  const [paidProduct] = await db
    .select({
      status: organizationProductEntitlement.status,
      source: organizationProductEntitlement.source,
    })
    .from(organizationProductEntitlement)
    .where(
      and(
        eq(organizationProductEntitlement.organizationId, organizationId),
        inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS]),
      ),
    )
    .limit(1);
  if (
    paidProduct?.source === 'stripe' &&
    ['trialing', 'active', 'past_due'].includes(paidProduct.status)
  ) {
    throw new ConflictError(
      'Resolve the active Stripe subscription before granting complimentary Docket Pro',
      'subscription_active',
    );
  }
}

/** Verify with Stripe that no active subscription exists before inserting an exemption. */
async function verifyNoProviderSubscription(
  organizationId: string,
  providerCheckKey: string,
): Promise<void> {
  await db
    .insert(billingProviderSync)
    .values({
      organizationId,
      operation: 'verify_complimentary_eligibility',
      status: 'running',
      idempotencyKey: providerCheckKey,
      attempts: 1,
    })
    .onConflictDoUpdate({
      target: billingProviderSync.idempotencyKey,
      set: {
        status: 'running',
        attempts: sql`${billingProviderSync.attempts} + 1`,
        lastError: null,
        completedAt: null,
        updatedAt: new Date(),
      },
    });

  let providerSubscription: Subscription | null;
  try {
    providerSubscription = await loadSingleCurrentSubscription(
      getContainer().billing,
      organizationId,
    );
  } catch (error) {
    const providerCause =
      error instanceof ProviderSubscriptionReadError ? error.providerCause : error;
    const message =
      providerCause instanceof Error
        ? providerCause.message
        : 'Provider subscription verification failed';
    await db
      .update(billingProviderSync)
      .set({ status: 'failed', lastError: message, nextAttemptAt: new Date() })
      .where(eq(billingProviderSync.idempotencyKey, providerCheckKey));
    throw error;
  }

  await db
    .update(billingProviderSync)
    .set({ status: 'succeeded', lastError: null, completedAt: new Date(), nextAttemptAt: null })
    .where(eq(billingProviderSync.idempotencyKey, providerCheckKey));

  if (providerSubscription) {
    throw new ConflictError(
      'Resolve the active Stripe subscription before granting complimentary Docket Pro',
      'subscription_active',
    );
  }
}

/** Atomically insert the exemption, billing account trial stamp, complimentary entitlement, and audit. */
async function insertExemptionTransaction(
  organizationId: string,
  reason: string,
  staffUserId: string,
  providerCheckKey: string,
): Promise<BillingExemptionRow> {
  try {
    return await db.transaction(async (tx) => {
      const accessStartedAt = new Date();
      const [inserted] = await tx
        .insert(billingExemption)
        .values({ organizationId, reason, grantedBy: staffUserId })
        .returning();
      /* v8 ignore next -- @preserve defensive: insert always returns the inserted row */
      if (!inserted) throw new NotFoundError('Exemption insert returned no row');
      await tx
        .insert(organizationBillingAccount)
        .values({
          organizationId,
          stripeCustomerId: null,
          trialConsumedAt: accessStartedAt,
        })
        .onConflictDoUpdate({
          target: organizationBillingAccount.organizationId,
          set: {
            // The inserted timestamp already carries the column encoder. A raw Date bound
            // inside `sql` bypasses that encoder and breaks the production postgres driver.
            trialConsumedAt: sql`coalesce(${organizationBillingAccount.trialConsumedAt}, excluded.trial_consumed_at)`,
            updatedAt: accessStartedAt,
          },
        });
      await tx
        .insert(organizationProductEntitlement)
        .values({
          organizationId,
          productKey: 'docket_pro',
          status: 'active',
          source: 'complimentary',
        })
        .onConflictDoUpdate({
          target: [
            organizationProductEntitlement.organizationId,
            organizationProductEntitlement.productKey,
          ],
          set: {
            status: 'active',
            source: 'complimentary',
            canceledAt: null,
            updatedAt: new Date(),
          },
        });
      await audit(tx, staffUserId, 'billing.exemption_granted', 'organization', organizationId, {
        exemptionId: inserted.id,
        reason,
      });
      return inserted;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ConflictError(
        'An active billing exemption already exists for this organization',
        'exemption_exists',
      );
    }
    const message = sqlErrorSummary(err, 'Complimentary entitlement transaction failed');
    await db
      .update(billingProviderSync)
      .set({
        status: 'failed',
        lastError: message,
        completedAt: null,
        nextAttemptAt: new Date(),
      })
      .where(eq(billingProviderSync.idempotencyKey, providerCheckKey));
    throw err;
  }
}

/**
 * Grant a complimentary Docket Pro billing exemption to an organization.
 *
 * @param organizationId - Target organization identifier.
 * @param reason - Operator-supplied justification recorded on the exemption and audit event.
 * @param staffUserId - Acting superadmin operator identifier.
 * @returns Newly inserted `billing_exemption` row.
 * @throws {ConflictError} When an active Stripe subscription or existing exemption conflicts.
 */
export async function grantBillingExemption(
  organizationId: string,
  reason: string,
  staffUserId: string,
): Promise<BillingExemptionRow> {
  await assertNoActiveStripeEntitlement(organizationId);
  const providerCheckKey = `billing:complimentary:${organizationId}:eligibility`;
  await verifyNoProviderSubscription(organizationId, providerCheckKey);
  const exemption = await insertExemptionTransaction(
    organizationId,
    reason,
    staffUserId,
    providerCheckKey,
  );
  await dispatchEssentialBillingNotice(db, {
    organizationId,
    idempotencyKey: `billing:complimentary:${exemption.id}:granted`,
    subject: 'Complimentary Docket Pro was granted',
    text: 'This workspace now has Complimentary Docket Pro. All current and future Pro features are available without a payment method or renewal.',
  }).catch(() => undefined);
  return exemption;
}

/**
 * Revoke an organization's active complimentary Docket Pro billing exemption.
 *
 * @param organizationId - Target organization identifier.
 * @param reason - Operator-supplied justification recorded on the audit event.
 * @param staffUserId - Acting superadmin operator identifier.
 * @returns Revoked `billing_exemption` row with `revokedAt` and `revokedBy` populated.
 * @throws {NotFoundError} When no active billing exemption exists for the organization.
 */
export async function revokeBillingExemption(
  organizationId: string,
  reason: string,
  staffUserId: string,
): Promise<BillingExemptionRow> {
  const revokedAt = new Date();
  const exemption = await db.transaction(async (tx) => {
    const [revoked] = await tx
      .update(billingExemption)
      .set({ revokedAt, revokedBy: staffUserId })
      .where(
        and(
          eq(billingExemption.organizationId, organizationId),
          isNull(billingExemption.revokedAt),
        ),
      )
      .returning();
    if (!revoked) throw new NotFoundError('Active billing exemption not found');
    await tx
      .update(organizationProductEntitlement)
      .set({ status: 'canceled', canceledAt: revokedAt })
      .where(
        and(
          eq(organizationProductEntitlement.organizationId, organizationId),
          inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS]),
          eq(organizationProductEntitlement.source, 'complimentary'),
        ),
      );
    await audit(tx, staffUserId, 'billing.exemption_revoked', 'organization', organizationId, {
      exemptionId: revoked.id,
      reason,
    });
    return revoked;
  });
  await dispatchEssentialBillingNotice(db, {
    organizationId,
    idempotencyKey: `billing:complimentary:${exemption.id}:revoked`,
    subject: 'Complimentary Docket Pro was revoked',
    text: 'Complimentary Docket Pro ended. Billing settings show the workspace access state and available next action.',
    urgent: true,
  }).catch(() => undefined);
  return exemption;
}
