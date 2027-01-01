/**
 * `@docket/api` — billing diagnostics, reconciliation, and trial-extension sub-router.
 *
 * Exposes `GET /:id/billing-state`, `POST /:id/reconcile`, and `POST /:id/extend-trial`
 * (mounted under `/orgs`). Imports only `schemas.ts` and `shared.ts` within this directory.
 */
import { applyBillingEvent } from '@docket/billing/application/lifecycle';
import { PRODUCT_KEYS } from '@docket/billing/contracts';
import {
  billingCredit,
  billingDiscountApplication,
  billingDiscountAward,
  billingProviderSync,
  db,
  organizationBillingAccount,
  organizationProductEntitlement,
} from '@docket/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';

import { AdminOrgOut, ExtendTrialBody } from '../../admin-dto';
import type { AppEnv, StaffRole } from '../../context';
import { getContainer } from '../../container';
import { ConflictError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { requireStaffRole } from '../../permissions/staff-guard';
import { loadSingleCurrentSubscription } from '../../services/billing-provider-state';
import { reconcileBilling } from '../../services/billing-reconciliation';
import { audit, idParam, loadActiveExemptOrgIds, loadOrg, toOrgOut } from '../admin-serializers';

import { AdminBillingReconciliationOut, AdminOrgBillingStateOut } from './schemas';
import { partnerAwardOut } from './shared';

/** Snapshot rows loaded concurrently for the admin billing diagnostics endpoint. */
interface BillingStateRows {
  readonly customer: typeof organizationBillingAccount.$inferSelect | undefined;
  readonly entitlement: typeof organizationProductEntitlement.$inferSelect | undefined;
  readonly reconciliation: typeof billingProviderSync.$inferSelect | undefined;
  readonly application: typeof billingDiscountApplication.$inferSelect | undefined;
  readonly award: typeof billingDiscountAward.$inferSelect | undefined;
  readonly credit: typeof billingCredit.$inferSelect | undefined;
}

/** Load the latest customer, entitlement, reconciliation, discount, and credit rows for an org. */
async function loadBillingStateRows(organizationId: string): Promise<BillingStateRows> {
  const [customers, entitlements, reconciliations, applications, awards, credits] =
    await Promise.all([
      db
        .select()
        .from(organizationBillingAccount)
        .where(eq(organizationBillingAccount.organizationId, organizationId))
        .limit(1),
      db
        .select()
        .from(organizationProductEntitlement)
        .where(
          and(
            eq(organizationProductEntitlement.organizationId, organizationId),
            inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS]),
          ),
        )
        .limit(1),
      db
        .select()
        .from(billingProviderSync)
        .where(
          and(
            eq(billingProviderSync.organizationId, organizationId),
            eq(billingProviderSync.operation, 'reconcile_billing'),
          ),
        )
        .orderBy(desc(billingProviderSync.updatedAt))
        .limit(1),
      db
        .select()
        .from(billingDiscountApplication)
        .where(eq(billingDiscountApplication.organizationId, organizationId))
        .orderBy(desc(billingDiscountApplication.createdAt))
        .limit(1),
      db
        .select()
        .from(billingDiscountAward)
        .where(eq(billingDiscountAward.organizationId, organizationId))
        .orderBy(desc(billingDiscountAward.createdAt))
        .limit(1),
      db
        .select()
        .from(billingCredit)
        .where(eq(billingCredit.organizationId, organizationId))
        .orderBy(desc(billingCredit.createdAt))
        .limit(1),
    ]);
  return {
    customer: customers[0],
    entitlement: entitlements[0],
    reconciliation: reconciliations[0],
    application: applications[0],
    award: awards[0],
    credit: credits[0],
  };
}

/** Map the customer row into the diagnostics DTO field. */
function serializeCustomer(
  customer: BillingStateRows['customer'],
): AdminOrgBillingStateOut['customer'] {
  if (!customer) return null;
  return {
    stripeCustomerId: customer.stripeCustomerId,
    billingCountry: customer.billingCountry,
    countryVerifiedAt: customer.countryVerifiedAt?.toISOString() ?? null,
    trialConsumedAt: customer.trialConsumedAt?.toISOString() ?? null,
  };
}

/** Map the entitlement mirror row into the diagnostics DTO field. */
function serializeEntitlement(
  entitlement: BillingStateRows['entitlement'],
): AdminOrgBillingStateOut['entitlement'] {
  if (!entitlement) return null;
  return {
    source: entitlement.source,
    status: entitlement.status,
    stripeSubscriptionId: entitlement.stripeSubscriptionId,
    currentPeriodEnd: entitlement.currentPeriodEnd?.toISOString() ?? null,
    graceEndsAt: entitlement.graceEndsAt?.toISOString() ?? null,
    cancelAtPeriodEnd: entitlement.cancelAtPeriodEnd,
    providerObservedAt: entitlement.providerObservedAt?.toISOString() ?? null,
  };
}

/** Map the latest reconciliation sync row into the diagnostics DTO field. */
function serializeReconciliation(
  reconciliation: BillingStateRows['reconciliation'],
): AdminOrgBillingStateOut['reconciliation'] {
  if (!reconciliation) return null;
  return {
    status: reconciliation.status,
    lastError: reconciliation.lastError,
    updatedAt: reconciliation.updatedAt.toISOString(),
  };
}

/** Map discount application, award, and credit rows into the diagnostics DTO fields. */
function serializeDiscountRows(rows: BillingStateRows): {
  readonly application: AdminOrgBillingStateOut['application'];
  readonly award: AdminOrgBillingStateOut['award'];
  readonly credit: AdminOrgBillingStateOut['credit'];
} {
  const { application, award, credit } = rows;
  return {
    application: application
      ? {
          id: application.id,
          programKey: application.programKey,
          status: application.status,
          submittedAt: application.submittedAt.toISOString(),
        }
      : null,
    award: award ? partnerAwardOut(award) : null,
    credit: credit
      ? {
          status: credit.status,
          currency: credit.currency,
          totalAmount: credit.totalAmount,
          providerCreditNoteId: credit.providerCreditNoteId,
        }
      : null,
  };
}

/** Build the complete staff billing diagnostics payload for an organization. */
async function loadOrgBillingState(
  organizationId: string,
  role: StaffRole,
): Promise<AdminOrgBillingStateOut> {
  const rows = await loadBillingStateRows(organizationId);
  return {
    permissions: {
      manageDiscounts: role === 'finance' || role === 'superadmin',
      manageComplimentary: role === 'superadmin',
    },
    customer: serializeCustomer(rows.customer),
    entitlement: serializeEntitlement(rows.entitlement),
    reconciliation: serializeReconciliation(rows.reconciliation),
    ...serializeDiscountRows(rows),
  };
}

/** Extend an eligible Stripe trial, apply the lifecycle event, and audit the change. */
async function extendOrganizationTrial(organizationId: string, days: number, staffUserId: string) {
  const org = await loadOrg(organizationId);
  const gateway = getContainer().billing;
  const current = await loadSingleCurrentSubscription(gateway, organizationId);
  if (current?.status !== 'trialing' || !current.trialEnd) {
    throw new ConflictError('Only an existing Stripe trial can be extended', 'trial_missing');
  }
  const operationKey = [
    'docket',
    'trial-extension',
    organizationId,
    current.id,
    current.trialEnd,
    String(days),
  ].join(':');
  const updated = await gateway.extendTrial(organizationId, days, operationKey);
  const observedAt = new Date().toISOString();
  await applyBillingEvent(
    db,
    {
      id: operationKey,
      type: 'subscription.updated',
      referenceId: organizationId,
      subscription: updated,
      createdAt: observedAt,
    },
    observedAt,
  );
  await audit(db, staffUserId, 'billing.trial_extended', 'organization', organizationId, {
    days,
    stripeSubscriptionId: current.id,
    previousTrialEnd: current.trialEnd,
    nextTrialEnd: updated.trialEnd,
  });
  const exemptIds = await loadActiveExemptOrgIds(db, [organizationId]);
  return toOrgOut(org, exemptIds);
}

/** Sub-router for organization billing diagnostics, reconciliation, and trial extensions. */
export const adminBillingStateRoutes = new Hono<AppEnv>()
  .get(
    '/:id/billing-state',
    apiDoc({
      tag: 'Admin',
      summary: 'Inspect organization billing state',
      response: AdminOrgBillingStateOut,
      description:
        'Shows the durable Stripe customer, entitlement mirror, reconciliation result, latest discount application, award, and issued credit. Support may inspect this state, but only finance and superadmins may make revenue decisions.',
    }),
    zParam(idParam),
    async (c) => {
      const { id } = c.req.valid('param');
      const { role } = c.get('staffCtx');
      await loadOrg(id);
      return ok(c, AdminOrgBillingStateOut, await loadOrgBillingState(id, role));
    },
  )
  .post(
    '/:id/reconcile',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Reconcile Stripe billing state',
      response: AdminBillingReconciliationOut,
      description:
        'Runs the same safe, idempotent Stripe reconciliation pass as the scheduler, then returns its counts. The organization id is checked before the pass. The worker may repair mirrors, but it never cancels duplicate subscriptions, issues money, or marks an unpaid subscription active without a provider snapshot.',
    }),
    zParam(idParam),
    async (c) => {
      const { id } = c.req.valid('param');
      const { staffUserId } = c.get('staffCtx');
      await loadOrg(id);
      const result = await reconcileBilling(
        db,
        getContainer().billing,
        getContainer().blob,
        new Date(),
        { organizationId: id },
      );
      await audit(db, staffUserId, 'billing.reconciled', 'organization', id, { ...result });
      return ok(c, AdminBillingReconciliationOut, result);
    },
  )
  .post(
    '/:id/extend-trial',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Extend an org trial',
      response: AdminOrgOut,
      description: `Extends an eligible current Stripe trial and reconciles the returned provider snapshot.

**Behavior.** Loads the organization and current Stripe subscription. The action rejects unless Stripe reports a trial with a trial end. Stripe receives the idempotent extension, and Docket applies the returned subscription snapshot through the normal entitlement state machine. The action never writes organization-retention fields or activates an unpaid database row.

**Access — finance+.** Gated by \`requireStaffRole('finance')\` on top of \`staffMiddleware\`: extending a trial is a revenue-affecting billing concession, so it is restricted to \`finance\` (and \`superadmin\`, which outranks it). \`support\` operators get \`403 forbidden\`; non-operators \`403\`; anonymous \`401\`.

**Side effects.** Writes a \`billing.trial_extended\` operator audit event (subject = the org) capturing the requested \`days\` and the previous lifecycle state.

**Related.** \`POST /admin/orgs/{id}/reconcile\` repairs safe provider drift. Customers reactivate paid access through the Stripe portal.`,
    }),
    zParam(idParam),
    zJson(ExtendTrialBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const { days } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      return ok(c, AdminOrgOut, await extendOrganizationTrial(id, days, staffUserId));
    },
  );
