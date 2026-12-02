/**
 * `@docket/api` — partner discount preview and grant workflows for admin billing routes.
 *
 * Owns the 15-minute preview freeze, confirmation verification, idempotent Stripe coupon/discount
 * application, unused-period credit note issuance, and failure tracking for partner awards.
 */
import { randomUUID } from 'node:crypto';

import { calculateUnusedPeriodCredit } from '@docket/billing/application/discounts';
import type { Subscription } from '@docket/billing/contracts';
import { billingCredit, billingDiscountAward, billingProviderSync, db } from '@docket/db';
import { and, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { getContainer } from '../../container';
import { ConflictError, PreconditionFailedError } from '../../error';
import { assertSubscriptionDiscountOwnership } from '../../services/billing-discount-ownership';
import { loadSingleCurrentSubscription } from '../../services/billing-provider-state';
import type { AdminCreditPreviewOut } from '../admin-discount-routes';
import { audit } from '../admin-serializers';

import {
  type PartnerDiscountAwardBody,
  type PartnerDiscountPreviewOut,
  StoredPartnerPreview,
  type StoredPartnerPreviewData,
} from './schemas';
import {
  assertPartnerAwardAvailable,
  docketProPriceKey,
  isRetryingPartnerAward,
  isUniqueViolation,
  loadCurrentAward,
  subscriptionFingerprint,
  type BillingDiscountAwardRow,
  type PartnerDiscountPreviewInput,
} from './shared';

/** Billing gateway instance retrieved from the API dependency container. */
type BillingGateway = ReturnType<typeof getContainer>['billing'];

/** Preview computation result combining persisted Stripe credit details with the public DTO. */
interface ComputedPartnerCredit {
  readonly invoice: StoredPartnerPreviewData['invoice'];
  readonly credit: StoredPartnerPreviewData['credit'];
  readonly publicCredit: z.input<typeof AdminCreditPreviewOut> | null;
}

/** Arguments for issuing and recording an unused-period partner credit note. */
interface IssuePartnerCreditParams {
  readonly gateway: BillingGateway;
  readonly organizationId: string;
  readonly awardId: string;
  readonly preview: StoredPartnerPreviewData;
  readonly syncKey: string;
  readonly now: Date;
}

/** Arguments for applying a partner discount award to Stripe and recording success. */
interface ExecutePartnerAwardParams {
  readonly organizationId: string;
  readonly staffUserId: string;
  readonly input: PartnerDiscountAwardBody;
  readonly preview: StoredPartnerPreviewData;
  readonly current: BillingDiscountAwardRow | undefined;
  readonly award: BillingDiscountAwardRow;
  readonly syncKey: string;
  readonly now: Date;
}

/** Compute the tax-aware unused-period credit preview for the latest recurring invoice. */
async function computePartnerCreditPreview(
  gateway: BillingGateway,
  organizationId: string,
  percentOff: number,
): Promise<ComputedPartnerCredit> {
  const invoice = await gateway.getLatestRecurringInvoice(organizationId);
  if (!invoice) {
    return { invoice: null, credit: null, publicCredit: null };
  }

  const baseAmount = calculateUnusedPeriodCredit({
    recurringAmount: invoice.recurringAmount,
    percentOff,
    periodStartsAt: new Date(invoice.periodStartsAt),
    periodEndsAt: new Date(invoice.periodEndsAt),
    approvedAt: new Date(),
  });
  if (baseAmount <= 0) {
    return { invoice, credit: null, publicCredit: null };
  }

  const credit = await gateway.previewCreditNote({
    invoiceId: invoice.invoiceId,
    invoiceLineId: invoice.lineId,
    baseAmount,
  });
  return {
    invoice,
    credit,
    publicCredit: {
      invoiceId: invoice.invoiceId,
      currency: invoice.currency,
      ...credit,
      servicePeriodStartsAt: invoice.periodStartsAt,
      servicePeriodEndsAt: invoice.periodEndsAt,
    },
  };
}

/** Derive the Stripe action label shown to finance during partner preview. */
function resolveProviderAction(
  subscription: Subscription | null,
): z.input<typeof PartnerDiscountPreviewOut>['providerAction'] {
  if (subscription === null) return 'attach_at_checkout';
  return subscription.status === 'trialing' ? 'apply_to_trial' : 'apply_to_subscription';
}

/**
 * Preview and persist the exact Stripe credit effect that finance will confirm before granting.
 *
 * @param organizationId - Target organization identifier.
 * @param input - Validated partner award preview request fields.
 * @returns Preview summary including the confirmation token valid for 15 minutes.
 * @throws {ConflictError} When the workspace already holds a non-retryable discount award.
 */
export async function createPartnerPreview(
  organizationId: string,
  input: PartnerDiscountPreviewInput,
): Promise<z.input<typeof PartnerDiscountPreviewOut>> {
  const currentAward = await loadCurrentAward(organizationId);
  assertPartnerAwardAvailable(currentAward, input);
  const gateway = getContainer().billing;
  const subscription = await loadSingleCurrentSubscription(gateway, organizationId);
  assertSubscriptionDiscountOwnership(subscription, currentAward);
  const { invoice, credit, publicCredit } = await computePartnerCreditPreview(
    gateway,
    organizationId,
    input.percentOff,
  );

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  const [stored] = await db
    .insert(billingProviderSync)
    .values({
      organizationId,
      operation: 'preview_partner_award',
      status: 'pending',
      idempotencyKey: `partner-award-preview:${randomUUID()}`,
      payload: {
        organizationId,
        input,
        invoice,
        credit,
        subscriptionFingerprint: subscriptionFingerprint(subscription),
        expiresAt: expiresAt.toISOString(),
      },
      nextAttemptAt: expiresAt,
    })
    .returning({ id: billingProviderSync.id });
  if (!stored) throw new Error('Partner award preview insert returned no row');

  return {
    organizationId,
    percentOff: input.percentOff,
    endsAt: input.endsAt,
    providerAction: resolveProviderAction(subscription),
    credit: publicCredit,
    confirmation: stored.id,
  };
}

/**
 * Load and validate the unexpired partner award preview confirmed by finance.
 *
 * @param confirmation - Preview sync row id returned by {@link createPartnerPreview}.
 * @param organizationId - Target organization identifier.
 * @param input - Grant request terms that must match the frozen preview.
 * @returns Validated stored preview payload.
 * @throws {PreconditionFailedError} When the preview is missing, expired, mismatched, or stale.
 */
export async function loadPartnerPreview(
  confirmation: string,
  organizationId: string,
  input: PartnerDiscountPreviewInput,
): Promise<StoredPartnerPreviewData> {
  const [stored] = await db
    .select()
    .from(billingProviderSync)
    .where(
      and(
        eq(billingProviderSync.id, confirmation),
        eq(billingProviderSync.operation, 'preview_partner_award'),
      ),
    )
    .limit(1);
  const parsed = stored ? StoredPartnerPreview.safeParse(stored.payload) : null;
  if (
    !parsed?.success ||
    parsed.data.organizationId !== organizationId ||
    parsed.data.input.percentOff !== input.percentOff ||
    parsed.data.input.endsAt !== input.endsAt ||
    parsed.data.input.reason !== input.reason ||
    new Date(parsed.data.expiresAt) <= new Date()
  ) {
    throw new PreconditionFailedError(
      'The partner discount preview expired or no longer matches this award',
    );
  }
  const subscription = await loadSingleCurrentSubscription(getContainer().billing, organizationId);
  if (subscriptionFingerprint(subscription) !== parsed.data.subscriptionFingerprint) {
    throw new PreconditionFailedError('The Stripe subscription changed after the preview');
  }
  return parsed.data;
}

/** Insert a new `applying` partner award or reset a matching `provider_failed` row for retry. */
async function prepareApplyingPartnerAward(
  organizationId: string,
  staffUserId: string,
  input: PartnerDiscountAwardBody,
  current: BillingDiscountAwardRow | undefined,
  now: Date,
): Promise<BillingDiscountAwardRow> {
  let award: BillingDiscountAwardRow | undefined;
  if (isRetryingPartnerAward(current, input) && current) {
    const [updated] = await db
      .update(billingDiscountAward)
      .set({ status: 'applying', providerSyncError: null })
      .where(eq(billingDiscountAward.id, current.id))
      .returning();
    award = updated;
  } else {
    try {
      const [inserted] = await db
        .insert(billingDiscountAward)
        .values({
          organizationId,
          percentOff: input.percentOff,
          status: 'applying',
          startsAt: now,
          endsAt: new Date(input.endsAt),
          reviewAt: new Date(input.endsAt),
          reason: input.reason,
          approvedByStaffId: staffUserId,
        })
        .returning();
      award = inserted;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(
          'This workspace already has a discount award',
          'discount_award_conflict',
        );
      }
      throw error;
    }
  }
  if (!award) throw new Error('Partner award insert returned no row');
  return award;
}

/** Upsert the `billing_provider_sync` execution record to `running` for an award grant. */
async function upsertPartnerSyncRunning(
  organizationId: string,
  awardId: string,
  syncKey: string,
): Promise<void> {
  await db
    .insert(billingProviderSync)
    .values({
      organizationId,
      awardId,
      operation: 'apply_partner_award',
      status: 'running',
      idempotencyKey: syncKey,
      attempts: 1,
    })
    .onConflictDoUpdate({
      target: billingProviderSync.idempotencyKey,
      set: {
        status: 'running',
        attempts: sql`${billingProviderSync.attempts} + 1`,
        lastError: null,
        completedAt: null,
      },
    });
}

/** Issue the Stripe credit note and persist the idempotent `billing_credit` row when applicable. */
async function issuePartnerCreditNote(params: IssuePartnerCreditParams): Promise<void> {
  const { gateway, organizationId, awardId, preview, syncKey, now } = params;
  const { invoice, credit: creditPreview } = preview;
  if (!invoice || !creditPreview) return;

  const issued = await gateway.issueCreditNote({
    invoiceId: invoice.invoiceId,
    invoiceLineId: invoice.lineId,
    baseAmount: creditPreview.baseAmount,
    creditAmount: creditPreview.postPaymentAmount,
    idempotencyKey: `${syncKey}:credit`,
    memo: `Partner discount effective ${now.toISOString().slice(0, 10)}`,
  });
  await db
    .insert(billingCredit)
    .values({
      organizationId,
      awardId,
      status: 'issued',
      currency: invoice.currency,
      baseAmount: issued.baseAmount,
      taxAmount: issued.taxAmount,
      totalAmount: issued.totalAmount,
      servicePeriodStartsAt: new Date(invoice.periodStartsAt),
      servicePeriodEndsAt: new Date(invoice.periodEndsAt),
      providerInvoiceId: invoice.invoiceId,
      providerCreditNoteId: issued.id,
      providerPreview: { ...creditPreview },
      issuedAt: now,
    })
    .onConflictDoNothing({ target: billingCredit.providerCreditNoteId });
}

/** Mark both the award and sync log failed after a Stripe error. */
async function recordPartnerAwardFailure(
  awardId: string,
  syncKey: string,
  error: unknown,
): Promise<never> {
  const message = error instanceof Error ? error.message : 'Provider synchronization failed';
  await Promise.all([
    db
      .update(billingDiscountAward)
      .set({ status: 'provider_failed', providerSyncError: message })
      .where(eq(billingDiscountAward.id, awardId)),
    db
      .update(billingProviderSync)
      .set({ status: 'failed', lastError: message })
      .where(eq(billingProviderSync.idempotencyKey, syncKey)),
  ]);
  throw new ConflictError(
    'Stripe did not confirm the partner discount. Finance can retry.',
    'billing_provider_sync_failed',
  );
}

/** Execute the Stripe coupon, subscription discount, credit note, and audit steps. */
async function executePartnerAwardApplication(
  params: ExecutePartnerAwardParams,
): Promise<BillingDiscountAwardRow> {
  const { organizationId, staffUserId, input, preview, current, award, syncKey, now } = params;
  const gateway = getContainer().billing;
  try {
    const coupon = await gateway.createDiscountCoupon({
      awardId: award.id,
      name: 'Partner discount',
      percentOff: award.percentOff,
      priceKey: docketProPriceKey(),
      idempotencyKey: `${syncKey}:coupon`,
    });
    const subscription = await loadSingleCurrentSubscription(gateway, organizationId);
    assertSubscriptionDiscountOwnership(subscription, current);
    const applied = subscription
      ? await gateway.applySubscriptionDiscount({
          referenceId: organizationId,
          couponId: coupon.id,
          idempotencyKey: `${syncKey}:subscription`,
        })
      : null;

    await issuePartnerCreditNote({
      gateway,
      organizationId,
      awardId: award.id,
      preview,
      syncKey,
      now,
    });

    const [updated] = await db
      .update(billingDiscountAward)
      .set({
        status: subscription ? 'active' : 'scheduled',
        providerCouponId: coupon.id,
        providerDiscountId: applied?.discountId ?? null,
      })
      .where(eq(billingDiscountAward.id, award.id))
      .returning();
    if (!updated) throw new Error('Partner award update returned no row');

    await db
      .update(billingProviderSync)
      .set({ status: 'succeeded', completedAt: now })
      .where(eq(billingProviderSync.idempotencyKey, syncKey));
    await audit(
      db,
      staffUserId,
      'billing.partner_discount_granted',
      'organization',
      organizationId,
      {
        awardId: updated.id,
        percentOff: updated.percentOff,
        endsAt: updated.endsAt.toISOString(),
        reason: input.reason,
      },
    );
    return updated;
  } catch (error) {
    return recordPartnerAwardFailure(award.id, syncKey, error);
  }
}

/**
 * Grant a private partner discount award after validating the confirmed preview.
 *
 * @param organizationId - Target organization identifier.
 * @param staffUserId - Acting finance or superadmin operator identifier.
 * @param input - Validated grant payload including confirmation token.
 * @returns Updated `billing_discount_award` row after provider synchronization.
 * @throws {PreconditionFailedError} When the confirmation preview expired or drifted.
 * @throws {ConflictError} When another award conflicts or Stripe synchronization fails.
 */
export async function grantPartnerAward(
  organizationId: string,
  staffUserId: string,
  input: PartnerDiscountAwardBody,
): Promise<BillingDiscountAwardRow> {
  const preview = await loadPartnerPreview(input.confirmation, organizationId, input);
  const current = await loadCurrentAward(organizationId);
  assertPartnerAwardAvailable(current, input);

  const now = new Date();
  const award = await prepareApplyingPartnerAward(organizationId, staffUserId, input, current, now);
  const syncKey = `discount-award:${award.id}:apply`;
  await upsertPartnerSyncRunning(organizationId, award.id, syncKey);

  return executePartnerAwardApplication({
    organizationId,
    staffUserId,
    input,
    preview,
    current,
    award,
    syncKey,
    now,
  });
}
