/**
 * `@docket/api` — approval preview calculation and confirmation snapshot persistence.
 *
 * Computes the exact award window, provider action, and tax-aware Stripe credit preview for
 * finance inspection, persists the snapshot for 15 minutes, and validates subscription stability
 * when finance confirms the decision.
 */
import { randomUUID } from 'node:crypto';

import { calculateUnusedPeriodCredit } from '@docket/billing/application/discounts';
import { billingDiscountAward, billingDiscountProgram, billingProviderSync, db } from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type {
  CreditNotePreview,
  RecurringInvoiceLine,
  Subscription,
} from '@docket/billing/contracts';
import { getContainer } from '../../container';
import { ConflictError, PreconditionFailedError } from '../../error';
import { assertSubscriptionDiscountOwnership } from '../../services/billing-discount-ownership';
import { loadSingleCurrentSubscription } from '../../services/billing-provider-state';

import {
  type AdminCreditPreviewOut,
  type AdminDiscountApprovalEffectOut,
  type ApprovalPreview,
  StoredApprovalPreview,
} from './schemas';
import {
  addUtcMonths,
  type DiscountApplicationRow,
  type DiscountAwardRow,
  type DiscountProgramRow,
} from './shared';

type BillingGateway = ReturnType<typeof getContainer>['billing'];
type PreviewProviderAction = z.input<typeof AdminDiscountApprovalEffectOut>['providerAction'];

interface PreviewContext {
  readonly program: DiscountProgramRow;
  readonly currentAward: DiscountAwardRow | null;
  readonly subscription: Subscription | null;
  readonly renewingCurrentProgram: boolean;
}

interface CalculatedCreditPreview {
  readonly invoice: RecurringInvoiceLine | null;
  readonly credit: CreditNotePreview | null;
  readonly publicCredit: z.input<typeof AdminCreditPreviewOut> | null;
}

/** Produce a stable provider snapshot key for preview confirmation. */
export function subscriptionFingerprint(subscription: Subscription | null): string | null {
  if (!subscription) return null;
  return JSON.stringify({
    id: subscription.id,
    customerId: subscription.customerId ?? null,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    trialEnd: subscription.trialEnd ?? null,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd ?? false,
    discountIds: [...(subscription.discountIds ?? [])].sort(),
    couponIds: [...(subscription.couponIds ?? [])].sort(),
  });
}

/**
 * Persist the exact provider effect that finance reviewed for fifteen minutes.
 *
 * @throws {Error} When the preview insert returns no row.
 */
export async function storeApprovalPreview(preview: ApprovalPreview): Promise<string> {
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  const [stored] = await db
    .insert(billingProviderSync)
    .values({
      organizationId: preview.output.organizationId,
      operation: 'preview_discount_approval',
      status: 'pending',
      idempotencyKey: `discount-approval-preview:${randomUUID()}`,
      payload: {
        applicationId: preview.output.applicationId,
        organizationId: preview.output.organizationId,
        output: preview.output,
        invoice: preview.invoice,
        credit: preview.credit,
        currentAwardId: preview.currentAward?.id ?? null,
        subscriptionFingerprint: subscriptionFingerprint(preview.subscription),
        expiresAt: expiresAt.toISOString(),
      },
      nextAttemptAt: expiresAt,
    })
    .returning({ id: billingProviderSync.id });
  if (!stored) throw new Error('Discount approval preview insert returned no row');
  return stored.id;
}

async function loadValidatedCurrentAward(awardId: string | null): Promise<DiscountAwardRow | null> {
  if (!awardId) return null;
  const [currentAward] = await db
    .select()
    .from(billingDiscountAward)
    .where(eq(billingDiscountAward.id, awardId))
    .limit(1);
  if (!currentAward || !['active', 'ending'].includes(currentAward.status)) {
    throw new PreconditionFailedError('The current discount award changed after the preview');
  }
  return currentAward;
}

/**
 * Load the exact unexpired provider effect that finance confirmed.
 *
 * @throws {PreconditionFailedError} When the preview is expired, mismatched, or stale.
 */
export async function loadApprovalPreview(
  confirmation: string,
  application: DiscountApplicationRow,
): Promise<ApprovalPreview> {
  const [stored] = await db
    .select()
    .from(billingProviderSync)
    .where(
      and(
        eq(billingProviderSync.id, confirmation),
        eq(billingProviderSync.operation, 'preview_discount_approval'),
      ),
    )
    .limit(1);
  const parsed = stored ? StoredApprovalPreview.safeParse(stored.payload) : null;
  if (!parsed?.success) {
    throw new PreconditionFailedError(
      'The discount approval preview expired or no longer matches this application',
    );
  }
  const previewData = parsed.data;
  if (
    previewData.applicationId !== application.id ||
    previewData.organizationId !== application.organizationId ||
    new Date(previewData.expiresAt) <= new Date()
  ) {
    throw new PreconditionFailedError(
      'The discount approval preview expired or no longer matches this application',
    );
  }
  const currentAward = await loadValidatedCurrentAward(previewData.currentAwardId);
  const subscription = await loadSingleCurrentSubscription(
    getContainer().billing,
    application.organizationId,
  );
  if (subscriptionFingerprint(subscription) !== previewData.subscriptionFingerprint) {
    throw new PreconditionFailedError('The Stripe subscription changed after the preview');
  }
  return {
    output: previewData.output,
    invoice: previewData.invoice,
    credit: previewData.credit,
    currentAward,
    subscription,
  };
}

async function loadPreviewContext(
  gateway: BillingGateway,
  application: DiscountApplicationRow,
): Promise<PreviewContext> {
  const [program] = await db
    .select()
    .from(billingDiscountProgram)
    .where(eq(billingDiscountProgram.key, application.programKey))
    .limit(1);
  if (!program?.active)
    throw new ConflictError('This discount program is not active', 'program_inactive');
  const [currentAward] = await db
    .select()
    .from(billingDiscountAward)
    .where(
      and(
        eq(billingDiscountAward.organizationId, application.organizationId),
        inArray(billingDiscountAward.status, [
          'scheduled',
          'applying',
          'active',
          'ending',
          'provider_failed',
        ]),
      ),
    )
    .limit(1);
  const subscription = await loadSingleCurrentSubscription(gateway, application.organizationId);
  const renewingCurrentProgram =
    currentAward?.programKey === application.programKey &&
    ['active', 'ending'].includes(currentAward.status);
  if (currentAward && !renewingCurrentProgram) {
    throw new ConflictError(
      'This workspace already has a discount award',
      'discount_award_conflict',
    );
  }
  assertSubscriptionDiscountOwnership(subscription, currentAward ?? undefined);
  return {
    program,
    currentAward: currentAward ?? null,
    subscription,
    renewingCurrentProgram,
  };
}

function buildRenewalApprovalPreview(
  application: DiscountApplicationRow,
  currentAward: DiscountAwardRow,
  program: DiscountProgramRow,
  subscription: Subscription | null,
): ApprovalPreview {
  const endsAt = addUtcMonths(currentAward.endsAt, program.reviewMonths);
  return {
    subscription,
    invoice: null,
    credit: null,
    currentAward,
    output: {
      applicationId: application.id,
      organizationId: application.organizationId,
      percentOff: currentAward.percentOff,
      reviewMonths: program.reviewMonths,
      startsAt: currentAward.startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      providerAction: 'renew_existing',
      credit: null,
    },
  };
}

async function calculateCreditPreview(
  gateway: BillingGateway,
  organizationId: string,
  percentOff: number,
  now: Date,
): Promise<CalculatedCreditPreview> {
  const invoice = await gateway.getLatestRecurringInvoice(organizationId);
  if (!invoice) return { invoice: null, credit: null, publicCredit: null };
  const baseAmount = calculateUnusedPeriodCredit({
    recurringAmount: invoice.recurringAmount,
    percentOff,
    periodStartsAt: new Date(invoice.periodStartsAt),
    periodEndsAt: new Date(invoice.periodEndsAt),
    approvedAt: now,
  });
  if (baseAmount <= 0) return { invoice, credit: null, publicCredit: null };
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

function resolveProviderAction(subscription: Subscription | null): PreviewProviderAction {
  if (subscription === null) return 'attach_at_checkout';
  return subscription.status === 'trialing' ? 'apply_to_trial' : 'apply_to_subscription';
}

/**
 * Build the provider and credit effects that finance must inspect before approval.
 *
 * @throws {ConflictError} When the discount program is inactive or conflicts with an active award.
 */
export async function previewApproval(
  application: DiscountApplicationRow,
  now = new Date(),
): Promise<ApprovalPreview> {
  const gateway = getContainer().billing;
  const ctx = await loadPreviewContext(gateway, application);
  if (ctx.currentAward && ctx.renewingCurrentProgram) {
    return buildRenewalApprovalPreview(
      application,
      ctx.currentAward,
      ctx.program,
      ctx.subscription,
    );
  }
  const startsAt =
    ctx.subscription?.status === 'trialing' && ctx.subscription.trialEnd
      ? new Date(ctx.subscription.trialEnd)
      : now;
  const endsAt = addUtcMonths(startsAt, ctx.program.reviewMonths);
  const { invoice, credit, publicCredit } = await calculateCreditPreview(
    gateway,
    application.organizationId,
    ctx.program.percentOff,
    now,
  );
  return {
    subscription: ctx.subscription,
    invoice,
    credit,
    currentAward: null,
    output: {
      applicationId: application.id,
      organizationId: application.organizationId,
      percentOff: ctx.program.percentOff,
      reviewMonths: ctx.program.reviewMonths,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      providerAction: resolveProviderAction(ctx.subscription),
      credit: publicCredit,
    },
  };
}
