/**
 * `@docket/api` — approval execution workflows for public discount applications.
 *
 * Handles idempotent replay for already-approved applications, renewal approval against an active
 * award, and new-award creation with retryable Stripe coupon, subscription, and credit sync.
 */
import { DISCOUNT_PROGRAMS } from '@docket/billing/catalog';
import {
  billingCredit,
  billingDiscountApplication,
  billingDiscountApplicationEvent,
  billingDiscountAward,
  billingProviderSync,
  db,
} from '@docket/db';
import { desc, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { getContainer } from '../../container';
import { ConflictError } from '../../error';
import { assertSubscriptionDiscountOwnership } from '../../services/billing-discount-ownership';
import { audit } from '../admin-serializers';

import type { AdminCreditPreviewOut, AdminDiscountApprovalOut, ApprovalPreview } from './schemas';
import {
  applicationOut,
  awardOut,
  type DiscountApplicationRow,
  type DiscountAwardRow,
  type OrganizationRow,
  programDisplayName,
  resolvePlanPriceKey,
  scheduleEvidenceDeletion,
  sendDiscountBillingNotice,
} from './shared';

type BillingGateway = ReturnType<typeof getContainer>['billing'];
type ApprovalOutPayload = z.input<typeof AdminDiscountApprovalOut>;
type CreditOutPayload = z.input<typeof AdminCreditPreviewOut>;

/** Parameters for executing a renewal approval against an existing active award. */
export interface RenewalApprovalParams {
  /** Application being approved. */
  readonly application: DiscountApplicationRow;
  /** Owning organization. */
  readonly org: OrganizationRow;
  /** Validated approval preview including the current award. */
  readonly preview: ApprovalPreview;
  /** Existing award being renewed. */
  readonly currentAward: DiscountAwardRow;
  /** Finance approval rationale. */
  readonly reason: string;
  /** Approving staff user identifier. */
  readonly staffUserId: string;
  /** Approval timestamp. */
  readonly now: Date;
}

/** Parameters for creating or retrying a new discount award. */
export interface NewApprovalParams {
  /** Application being approved. */
  readonly application: DiscountApplicationRow;
  /** Owning organization. */
  readonly org: OrganizationRow;
  /** Validated approval preview. */
  readonly preview: ApprovalPreview;
  /** Finance approval rationale. */
  readonly reason: string;
  /** Approving staff user identifier. */
  readonly staffUserId: string;
  /** Approval timestamp. */
  readonly now: Date;
}

interface ProviderApplyResult {
  readonly couponId: string;
  readonly discountId: string | null;
  readonly creditOut: CreditOutPayload | null;
}

interface IssueCreditParams {
  readonly gateway: BillingGateway;
  readonly application: DiscountApplicationRow;
  readonly awardId: string;
  readonly preview: ApprovalPreview;
  readonly syncKey: string;
  readonly now: Date;
}

interface CommitApprovedAwardParams {
  readonly application: DiscountApplicationRow;
  readonly awardId: string;
  readonly subscriptionPresent: boolean;
  readonly couponId: string;
  readonly discountId: string | null;
  readonly reason: string;
  readonly staffUserId: string;
  readonly syncKey: string;
  readonly now: Date;
}

/**
 * Return the already-created award when finance repeats an approval on an approved application.
 *
 * @throws {ConflictError} When the approved application has no corresponding award row.
 */
export async function findExistingApproval(
  application: DiscountApplicationRow,
  org: OrganizationRow,
): Promise<ApprovalOutPayload> {
  const [existing] = await db
    .select()
    .from(billingDiscountAward)
    .where(eq(billingDiscountAward.applicationId, application.id))
    .orderBy(desc(billingDiscountAward.createdAt))
    .limit(1);
  if (!existing) throw new ConflictError('Approved application has no award');
  return {
    application: applicationOut(application, org),
    award: awardOut(existing),
    credit: null,
  };
}

async function ensureRenewalProviderDiscount(
  gateway: BillingGateway,
  application: DiscountApplicationRow,
  currentAward: DiscountAwardRow,
  preview: ApprovalPreview,
): Promise<string | null> {
  const observedProviderDiscountId = assertSubscriptionDiscountOwnership(
    preview.subscription,
    currentAward,
  );
  if (!preview.subscription || observedProviderDiscountId) {
    return observedProviderDiscountId ?? currentAward.providerDiscountId;
  }
  if (!currentAward.providerCouponId) {
    throw new ConflictError(
      'The award has no confirmed Stripe coupon. Finance must reconcile it before renewal.',
      'billing_provider_sync_failed',
    );
  }
  const applied = await gateway.applySubscriptionDiscount({
    referenceId: application.organizationId,
    couponId: currentAward.providerCouponId,
    idempotencyKey: `discount-award:${currentAward.id}:renew:${application.id}`,
  });
  return applied.discountId;
}

/**
 * Execute an approval that renews an existing active public-program award.
 *
 * @throws {ConflictError} When the existing award lacks a confirmed Stripe coupon.
 */
export async function executeRenewalApproval(
  params: RenewalApprovalParams,
): Promise<ApprovalOutPayload> {
  const { application, org, preview, currentAward, reason, staffUserId, now } = params;
  const gateway = getContainer().billing;
  const providerDiscountId = await ensureRenewalProviderDiscount(
    gateway,
    application,
    currentAward,
    preview,
  );
  const result = await db.transaction(async (tx) => {
    const [updatedAward] = await tx
      .update(billingDiscountAward)
      .set({
        status: preview.subscription ? 'active' : 'scheduled',
        endsAt: new Date(preview.output.endsAt),
        reviewAt: new Date(preview.output.endsAt),
        reason,
        providerDiscountId,
      })
      .where(eq(billingDiscountAward.id, currentAward.id))
      .returning();
    const [updatedApplication] = await tx
      .update(billingDiscountApplication)
      .set({ status: 'approved', decisionReason: reason, decidedAt: now })
      .where(eq(billingDiscountApplication.id, application.id))
      .returning();
    if (!updatedAward || !updatedApplication) {
      throw new Error('Discount renewal update returned no row');
    }
    await tx.insert(billingDiscountApplicationEvent).values({
      applicationId: application.id,
      type: 'approved',
      reason,
      staffUserId,
    });
    return { updatedAward, updatedApplication };
  });
  await scheduleEvidenceDeletion(application.id, now);
  await audit(
    db,
    staffUserId,
    'billing.discount_renewed',
    'discount_award',
    result.updatedAward.id,
    {
      reason,
      applicationId: application.id,
      endsAt: preview.output.endsAt,
    },
  );
  await sendDiscountBillingNotice({
    organizationId: application.organizationId,
    idempotencyKey: `billing:discount-award:${result.updatedAward.id}:renew:${application.id}`,
    subject: 'Your Docket Pro discount was renewed',
    text: `Finance renewed the ${String(result.updatedAward.percentOff)}% discount through ${preview.output.endsAt.slice(0, 10)}.`,
  });
  return {
    application: applicationOut(result.updatedApplication, org),
    award: awardOut(result.updatedAward),
    credit: null,
  };
}

async function upsertApplyingAward(params: NewApprovalParams): Promise<DiscountAwardRow> {
  const { application, preview, reason, staffUserId } = params;
  const [failedAward] = await db
    .select()
    .from(billingDiscountAward)
    .where(eq(billingDiscountAward.applicationId, application.id))
    .orderBy(desc(billingDiscountAward.createdAt))
    .limit(1);
  if (failedAward) {
    const [reopened] = await db
      .update(billingDiscountAward)
      .set({ status: 'applying', providerSyncError: null, reason })
      .where(eq(billingDiscountAward.id, failedAward.id))
      .returning();
    if (!reopened) throw new Error('Discount award insert returned no row');
    return reopened;
  }
  const [inserted] = await db
    .insert(billingDiscountAward)
    .values({
      organizationId: application.organizationId,
      applicationId: application.id,
      programKey: application.programKey,
      percentOff: preview.output.percentOff,
      status: 'applying',
      startsAt: new Date(preview.output.startsAt),
      endsAt: new Date(preview.output.endsAt),
      reviewAt: new Date(preview.output.endsAt),
      reason,
      approvedByStaffId: staffUserId,
    })
    .returning();
  if (!inserted) throw new Error('Discount award insert returned no row');
  return inserted;
}

async function issuePreviewedCredit(params: IssueCreditParams): Promise<CreditOutPayload | null> {
  const { gateway, application, awardId, preview, syncKey, now } = params;
  if (!preview.credit || !preview.invoice) return preview.output.credit;
  const issued = await gateway.issueCreditNote({
    invoiceId: preview.invoice.invoiceId,
    invoiceLineId: preview.invoice.lineId,
    baseAmount: preview.credit.baseAmount,
    creditAmount: preview.credit.postPaymentAmount,
    idempotencyKey: `${syncKey}:credit`,
    memo: `${programDisplayName(application.programKey)} discount effective ${now.toISOString().slice(0, 10)}`,
  });
  await db
    .insert(billingCredit)
    .values({
      organizationId: application.organizationId,
      awardId,
      status: 'issued',
      currency: preview.invoice.currency,
      baseAmount: issued.baseAmount,
      taxAmount: issued.taxAmount,
      totalAmount: issued.totalAmount,
      servicePeriodStartsAt: new Date(preview.invoice.periodStartsAt),
      servicePeriodEndsAt: new Date(preview.invoice.periodEndsAt),
      providerInvoiceId: preview.invoice.invoiceId,
      providerCreditNoteId: issued.id,
      providerPreview: { ...preview.credit },
      issuedAt: now,
    })
    .onConflictDoNothing({ target: billingCredit.providerCreditNoteId });
  return {
    invoiceId: preview.invoice.invoiceId,
    currency: preview.invoice.currency,
    ...issued,
    servicePeriodStartsAt: preview.invoice.periodStartsAt,
    servicePeriodEndsAt: preview.invoice.periodEndsAt,
  };
}

async function applyDiscountWithProvider(
  params: IssueCreditParams,
  percentOff: number,
): Promise<ProviderApplyResult> {
  const { gateway, application, awardId, preview, syncKey } = params;
  const planKey =
    preview.subscription?.productKey ?? DISCOUNT_PROGRAMS[application.programKey].applicablePlanKey;
  const coupon = await gateway.createDiscountCoupon({
    awardId,
    name: `${programDisplayName(application.programKey)} discount`,
    percentOff,
    priceKey: resolvePlanPriceKey(planKey),
    idempotencyKey: `${syncKey}:coupon`,
  });
  const applied = preview.subscription
    ? await gateway.applySubscriptionDiscount({
        referenceId: application.organizationId,
        couponId: coupon.id,
        idempotencyKey: `${syncKey}:subscription`,
      })
    : null;
  const creditOut = await issuePreviewedCredit(params);
  return { couponId: coupon.id, discountId: applied?.discountId ?? null, creditOut };
}

async function commitApprovedAward(params: CommitApprovedAwardParams) {
  const {
    application,
    awardId,
    subscriptionPresent,
    couponId,
    discountId,
    reason,
    staffUserId,
    syncKey,
    now,
  } = params;
  return db.transaction(async (tx) => {
    const [updatedAward] = await tx
      .update(billingDiscountAward)
      .set({
        status: subscriptionPresent ? 'active' : 'scheduled',
        providerCouponId: couponId,
        providerDiscountId: discountId,
        providerSyncError: null,
      })
      .where(eq(billingDiscountAward.id, awardId))
      .returning();
    const [updatedApplication] = await tx
      .update(billingDiscountApplication)
      .set({ status: 'approved', decisionReason: reason, decidedAt: now })
      .where(eq(billingDiscountApplication.id, application.id))
      .returning();
    if (!updatedAward || !updatedApplication) {
      throw new Error('Discount approval update returned no row');
    }
    await tx.insert(billingDiscountApplicationEvent).values({
      applicationId: application.id,
      type: 'approved',
      reason,
      staffUserId,
    });
    await tx
      .update(billingProviderSync)
      .set({ status: 'succeeded', completedAt: now })
      .where(eq(billingProviderSync.idempotencyKey, syncKey));
    return { updatedAward, updatedApplication };
  });
}

async function markProviderApprovalFailed(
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
    'Stripe did not confirm the discount. Finance can retry this approval.',
    'billing_provider_sync_failed',
  );
}

/**
 * Create (or reopen) an award, synchronize with Stripe, and commit the approved application.
 *
 * @throws {ConflictError} When Stripe fails to confirm the coupon, subscription discount, or credit.
 */
export async function executeNewApproval(params: NewApprovalParams): Promise<ApprovalOutPayload> {
  const { application, org, preview, reason, staffUserId, now } = params;
  const award = await upsertApplyingAward(params);
  const syncKey = `discount-award:${award.id}:apply`;
  await db
    .insert(billingProviderSync)
    .values({
      organizationId: application.organizationId,
      awardId: award.id,
      operation: 'apply_discount_award',
      status: 'running',
      idempotencyKey: syncKey,
      attempts: 1,
    })
    .onConflictDoUpdate({
      target: billingProviderSync.idempotencyKey,
      set: { status: 'running', attempts: 1, lastError: null, updatedAt: now },
    });

  const gateway = getContainer().billing;
  try {
    const providerResult = await applyDiscountWithProvider(
      { gateway, application, awardId: award.id, preview, syncKey, now },
      award.percentOff,
    );
    const result = await commitApprovedAward({
      application,
      awardId: award.id,
      subscriptionPresent: Boolean(preview.subscription),
      couponId: providerResult.couponId,
      discountId: providerResult.discountId,
      reason,
      staffUserId,
      syncKey,
      now,
    });
    await scheduleEvidenceDeletion(application.id, now);
    await audit(
      db,
      staffUserId,
      'billing.discount_approved',
      'discount_application',
      application.id,
      { reason, awardId: result.updatedAward.id },
    );
    await sendDiscountBillingNotice({
      organizationId: application.organizationId,
      idempotencyKey: `billing:discount-application:${application.id}:approved`,
      subject: 'Your Docket Pro discount was approved',
      text: providerResult.creditOut
        ? `Finance approved your ${String(result.updatedAward.percentOff)}% discount. Billing settings show the account credit that Stripe issued.`
        : `Finance approved your ${String(result.updatedAward.percentOff)}% discount. Billing settings show when it starts and when eligibility is reviewed.`,
    });
    return {
      application: applicationOut(result.updatedApplication, org),
      award: awardOut(result.updatedAward),
      credit: providerResult.creditOut,
    };
  } catch (error) {
    return markProviderApprovalFailed(award.id, syncKey, error);
  }
}
