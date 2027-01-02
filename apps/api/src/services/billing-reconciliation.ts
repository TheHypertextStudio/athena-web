/** Scheduled Stripe mirror repair, award expiry, and private-evidence retention. */
import { PRODUCT_KEYS, type BillingGateway, type Subscription } from '@docket/billing/contracts';
import { applyBillingEvent } from '@docket/billing/application/lifecycle';
import type { BlobStore } from '@docket/blob-store';
import {
  billingDiscountAward,
  billingProviderSync,
  type Database,
  organizationBillingAccount,
  organizationProductEntitlement,
} from '@docket/db';
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';

import { dispatchEssentialBillingNotice } from './billing-notifications';
import {
  advanceAwards,
  expireApplications,
  purgeExpiredEvidence,
  sendAwardReviewReminders,
} from './billing-reconciliation-maintenance';

/** Counts returned by one billing reconciliation pass. */
export interface BillingReconciliationResult {
  /** Billing accounts inspected. */
  readonly accounts: number;
  /** Entitlement mirrors safely refreshed from one canonical Stripe subscription. */
  readonly repaired: number;
  /** Organizations that require operator attention. */
  readonly alerts: number;
  /** Awards moved into their ending or expired state. */
  readonly awardsAdvanced: number;
  /** Private evidence objects deleted after their retention deadline. */
  readonly evidenceDeleted: number;
}

/** Optional boundary for a staff-requested reconciliation. Scheduled passes remain installation-wide. */
export interface BillingReconciliationOptions {
  /** Inspect only this organization and skip installation-wide award and evidence maintenance. */
  readonly organizationId?: string;
}

/**
 * Reconcile provider subscriptions without making financial decisions.
 *
 * @remarks
 * One canonical subscription may repair Docket's access mirror. Multiple current subscriptions
 * create an operator alert and remain untouched. This worker never cancels a duplicate, issues
 * money, or changes a finance decision.
 *
 * @param database - Docket database.
 * @param gateway - Stripe provider boundary.
 * @param blob - Private object-storage boundary.
 * @param now - Stable timestamp for this pass.
 * @param options - Optional organization scope for a staff-requested repair.
 * @returns reconciliation counts for monitoring.
 */
export async function reconcileBilling(
  database: Database,
  gateway: BillingGateway,
  blob: BlobStore,
  now: Date,
  options: BillingReconciliationOptions = {},
): Promise<BillingReconciliationResult> {
  let alerts = await backfillLegacyBillingAccounts(database, gateway, now, options.organizationId);
  const accounts = options.organizationId
    ? await database
        .select()
        .from(organizationBillingAccount)
        .where(eq(organizationBillingAccount.organizationId, options.organizationId))
    : await database.select().from(organizationBillingAccount);
  let repaired = 0;
  for (const account of accounts) {
    const outcome = await reconcileAccount(database, gateway, account, now);
    if (outcome.repaired) repaired += 1;
    if (outcome.alert) alerts += 1;
  }
  if (options.organizationId) {
    return {
      accounts: accounts.length,
      repaired,
      alerts,
      awardsAdvanced: 0,
      evidenceDeleted: 0,
    };
  }
  await sendAwardReviewReminders(database, now);
  const awards = await advanceAwards(database, gateway, now);
  for (const failure of awards.failures) {
    await recordReconciliation(database, {
      organizationId: failure.organizationId,
      now,
      status: 'failed',
      payload: { awardId: failure.awardId, operation: 'end_discount_award' },
      lastError: failure.message,
    });
  }
  await expireApplications(database, now);
  const evidenceDeleted = await purgeExpiredEvidence(database, blob, now);
  return {
    accounts: accounts.length,
    repaired,
    alerts: alerts + awards.failures.length,
    awardsAdvanced: awards.advanced,
    evidenceDeleted,
  };
}

interface RecordReconciliationInput {
  readonly organizationId: string;
  readonly now: Date;
  readonly status: 'succeeded' | 'failed';
  readonly payload: Record<string, unknown>;
  readonly lastError: string | null;
}

interface AccountReconciliationOutcome {
  readonly repaired: boolean;
  readonly alert: boolean;
}

interface PreviousEntitlementSnapshot {
  readonly status: typeof organizationProductEntitlement.$inferSelect.status;
  readonly graceEndsAt: Date | null;
}

interface CanonicalSubscriptionResult {
  readonly ok: true;
  readonly subscriptionCount: number;
  readonly subscription: Subscription | undefined;
}

interface CanonicalSubscriptionFailure {
  readonly ok: false;
}

interface ActiveSubscriptionOutcome {
  readonly repaired: boolean;
  readonly rejectedForCountry: boolean;
  readonly discountMismatch: string | null;
}

type BillingAccountRow = typeof organizationBillingAccount.$inferSelect;
type EntitlementRow = typeof organizationProductEntitlement.$inferSelect;

async function backfillLegacyBillingAccounts(
  database: Database,
  gateway: BillingGateway,
  now: Date,
  organizationId: string | undefined,
): Promise<number> {
  const legacyEntitlements = await database
    .select({ organizationId: organizationProductEntitlement.organizationId })
    .from(organizationProductEntitlement)
    .leftJoin(
      organizationBillingAccount,
      eq(organizationBillingAccount.organizationId, organizationProductEntitlement.organizationId),
    )
    .where(
      and(
        eq(organizationProductEntitlement.source, 'stripe'),
        or(
          isNull(organizationBillingAccount.organizationId),
          isNull(organizationBillingAccount.stripeCustomerId),
        ),
        organizationId
          ? eq(organizationProductEntitlement.organizationId, organizationId)
          : undefined,
      ),
    );
  let alerts = 0;
  for (const legacy of legacyEntitlements) {
    const failed = await backfillOneLegacyAccount(database, gateway, legacy.organizationId, now);
    if (failed) alerts += 1;
  }
  return alerts;
}

async function backfillOneLegacyAccount(
  database: Database,
  gateway: BillingGateway,
  organizationId: string,
  now: Date,
): Promise<boolean> {
  try {
    const subscriptions = await gateway.listSubscriptions(organizationId);
    const customerIds = [
      ...new Set(
        subscriptions
          .map((subscription) => subscription.customerId)
          .filter((customerId): customerId is string => Boolean(customerId)),
      ),
    ];
    const [customerId] = customerIds;
    if (subscriptions.length === 0 || customerIds.length !== 1 || !customerId) {
      await recordReconciliation(database, {
        organizationId,
        now,
        status: 'failed',
        payload: { subscriptionCount: subscriptions.length },
        lastError: 'Existing Stripe entitlement does not resolve to one billing customer.',
      });
      return true;
    }
    await database
      .insert(organizationBillingAccount)
      .values({
        organizationId,
        stripeCustomerId: customerId,
        countryVerificationRequired: false,
      })
      .onConflictDoUpdate({
        target: organizationBillingAccount.organizationId,
        set: {
          stripeCustomerId: customerId,
          countryVerificationRequired: false,
          updatedAt: now,
        },
        setWhere: isNull(organizationBillingAccount.stripeCustomerId),
      });
    return false;
  } catch (error) {
    await recordReconciliation(database, {
      organizationId,
      now,
      status: 'failed',
      payload: {},
      lastError: error instanceof Error ? error.message : 'Legacy billing customer backfill failed',
    });
    return true;
  }
}

async function reconcileAccount(
  database: Database,
  gateway: BillingGateway,
  account: BillingAccountRow,
  now: Date,
): Promise<AccountReconciliationOutcome> {
  try {
    if (!account.stripeCustomerId) return { repaired: false, alert: false };
    const [mirroredEntitlement] = await database
      .select()
      .from(organizationProductEntitlement)
      .where(
        and(
          eq(organizationProductEntitlement.organizationId, account.organizationId),
          inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS]),
          eq(organizationProductEntitlement.source, 'stripe'),
        ),
      )
      .limit(1);
    const resolved = await resolveCanonicalSubscription(
      database,
      gateway,
      account,
      mirroredEntitlement,
      now,
    );
    if (!resolved.ok) return { repaired: false, alert: true };
    const { subscription, subscriptionCount } = resolved;
    let discountMismatch: string | null = null;
    if (subscription) {
      const outcome = await reconcileActiveSubscription(
        database,
        gateway,
        account,
        subscription,
        now,
      );
      if (outcome.rejectedForCountry) return { repaired: outcome.repaired, alert: true };
      discountMismatch = outcome.discountMismatch;
    }
    const invoice = subscription
      ? await gateway.getLatestRecurringInvoice(account.organizationId)
      : null;
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: discountMismatch ? 'failed' : 'succeeded',
      payload: {
        customerId: account.stripeCustomerId,
        subscriptionCount,
        subscriptionStatus: subscription?.status ?? null,
        invoiceStatus: invoice?.invoiceStatus ?? null,
        discountIds: subscription?.discountIds ?? [],
        couponIds: subscription?.couponIds ?? [],
      },
      lastError: discountMismatch,
    });
    return { repaired: subscription !== undefined, alert: discountMismatch !== null };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Billing reconciliation failed';
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: 'failed',
      payload: {},
      lastError: message,
    });
    return { repaired: false, alert: true };
  }
}

async function resolveCanonicalSubscription(
  database: Database,
  gateway: BillingGateway,
  account: BillingAccountRow,
  mirroredEntitlement: EntitlementRow | undefined,
  now: Date,
): Promise<CanonicalSubscriptionResult | CanonicalSubscriptionFailure> {
  const subscriptions = await gateway.listSubscriptions(account.organizationId);
  const current = subscriptions.filter((subscription) => subscription.status !== 'canceled');
  if (current.length > 1) {
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: 'failed',
      payload: { subscriptionCount: current.length },
      lastError: 'Multiple current Stripe subscriptions require finance review.',
    });
    return { ok: false };
  }
  let subscription = current[0];
  if (!subscription && mirroredEntitlement?.stripeSubscriptionId) {
    subscription =
      (await gateway.getSubscriptionById(
        mirroredEntitlement.stripeSubscriptionId,
        account.organizationId,
      )) ?? undefined;
    if (!subscription) {
      await recordReconciliation(database, {
        organizationId: account.organizationId,
        now,
        status: 'failed',
        payload: { subscriptionId: mirroredEntitlement.stripeSubscriptionId },
        lastError: 'Stripe could not confirm the stored subscription state.',
      });
      return { ok: false };
    }
  } else if (
    !subscription &&
    mirroredEntitlement &&
    ['trialing', 'active', 'past_due'].includes(mirroredEntitlement.status)
  ) {
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: 'failed',
      payload: {},
      lastError: 'The active Stripe entitlement has no stored subscription ID.',
    });
    return { ok: false };
  }
  return { ok: true, subscriptionCount: current.length, subscription };
}

async function reconcileActiveSubscription(
  database: Database,
  gateway: BillingGateway,
  account: BillingAccountRow,
  subscription: Subscription,
  now: Date,
): Promise<ActiveSubscriptionOutcome> {
  if (subscription.customerId && subscription.customerId !== account.stripeCustomerId) {
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: 'failed',
      payload: { subscriptionId: subscription.id },
      lastError: 'Stripe subscription customer does not match the durable billing account.',
    });
    return { repaired: false, rejectedForCountry: true, discountMismatch: null };
  }
  const country = account.stripeCustomerId
    ? await gateway.getCustomerBillingCountry(account.stripeCustomerId)
    : null;
  if (!country) {
    await recordReconciliation(database, {
      organizationId: account.organizationId,
      now,
      status: 'failed',
      payload: { subscriptionId: subscription.id },
      lastError: 'Stripe billing country is not available yet.',
    });
    return { repaired: false, rejectedForCountry: true, discountMismatch: null };
  }
  const enforceLaunchCountry =
    account.countryVerificationRequired || account.billingCountry === 'US';
  if (country !== 'US' && enforceLaunchCountry) {
    await handleNonUsSubscription(database, gateway, account, subscription, country, now);
    return { repaired: true, rejectedForCountry: true, discountMismatch: null };
  }
  await recordCountryVerification(database, account.organizationId, country, now);
  const previous = await loadPreviousEntitlement(database, account.organizationId, 'docket_pro');
  await applyBillingEvent(
    database,
    reconciliationEvent(account.organizationId, subscription, now),
    now.toISOString(),
  );
  const discountMismatch = await reconcileSubscriptionDiscounts(
    database,
    account.organizationId,
    subscription,
    now,
  );
  await notifyAccessChanged(database, account.organizationId, previous, subscription);
  await notifyGraceExpired(database, account.organizationId, previous, subscription, now);
  return { repaired: true, rejectedForCountry: false, discountMismatch };
}

async function handleNonUsSubscription(
  database: Database,
  gateway: BillingGateway,
  account: BillingAccountRow,
  initialSubscription: Subscription,
  country: string,
  now: Date,
): Promise<void> {
  await recordCountryVerification(database, account.organizationId, country, now);
  let subscription = initialSubscription;
  if (subscription.status !== 'canceled' && subscription.cancelAtPeriodEnd !== true) {
    subscription = await gateway.cancelSubscriptionById(
      subscription.id,
      account.organizationId,
      `billing-country:reconcile:${account.organizationId}:${subscription.id}:cancel`,
      subscription.status !== 'trialing',
    );
    if (subscription.customerId && subscription.customerId !== account.stripeCustomerId) {
      throw new Error('Stripe subscription customer changed during country cancellation.');
    }
  }
  const previous = await loadPreviousEntitlement(database, account.organizationId, 'all');
  await applyBillingEvent(
    database,
    reconciliationEvent(account.organizationId, subscription, now),
    now.toISOString(),
  );
  await notifyAccessChanged(database, account.organizationId, previous, subscription);
  await recordReconciliation(database, {
    organizationId: account.organizationId,
    now,
    status: 'failed',
    payload: { subscriptionId: subscription.id, billingCountry: country },
    lastError: 'The launch accepts US billing addresses only.',
  });
}

async function recordCountryVerification(
  database: Database,
  organizationId: string,
  country: string,
  now: Date,
): Promise<void> {
  await database
    .update(organizationBillingAccount)
    .set({
      billingCountry: country,
      countryVerifiedAt: now,
      countryVerificationRequired: false,
    })
    .where(eq(organizationBillingAccount.organizationId, organizationId));
}

async function loadPreviousEntitlement(
  database: Database,
  organizationId: string,
  scope: 'all' | 'docket_pro',
): Promise<PreviousEntitlementSnapshot | undefined> {
  const productPredicate =
    scope === 'all'
      ? inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS])
      : eq(organizationProductEntitlement.productKey, 'docket_pro');
  const [previous] = await database
    .select({
      status: organizationProductEntitlement.status,
      graceEndsAt: organizationProductEntitlement.graceEndsAt,
    })
    .from(organizationProductEntitlement)
    .where(and(eq(organizationProductEntitlement.organizationId, organizationId), productPredicate))
    .limit(1);
  return previous;
}

async function reconcileSubscriptionDiscounts(
  database: Database,
  organizationId: string,
  subscription: Subscription,
  now: Date,
): Promise<string | null> {
  const [award] = await database
    .select()
    .from(billingDiscountAward)
    .where(
      and(
        eq(billingDiscountAward.organizationId, organizationId),
        inArray(billingDiscountAward.status, ['scheduled', 'active', 'ending']),
        gt(billingDiscountAward.endsAt, now),
      ),
    )
    .limit(1);
  const providerDiscountIds = subscription.discountIds ?? [];
  const providerCouponIds = subscription.couponIds ?? [];
  if (!award) {
    return providerDiscountIds.length > 0 || providerCouponIds.length > 0
      ? 'Stripe has a subscription discount without a current Docket award.'
      : null;
  }
  const publicAwardIsTrialing = award.programKey !== null && subscription.status === 'trialing';
  const discountMatches =
    (award.providerDiscountId !== null && providerDiscountIds.includes(award.providerDiscountId)) ||
    (award.providerCouponId !== null && providerCouponIds.includes(award.providerCouponId));
  const hasOneProviderDiscount = providerDiscountIds.length === 1 && providerCouponIds.length === 1;
  if (!discountMatches || !hasOneProviderDiscount) {
    return 'Stripe subscription discounts do not exactly match the current Docket award.';
  }
  if (publicAwardIsTrialing || award.status === 'scheduled' || award.providerDiscountId === null) {
    await database
      .update(billingDiscountAward)
      .set({
        status: publicAwardIsTrialing ? 'scheduled' : 'active',
        providerDiscountId: providerDiscountIds[0] ?? award.providerDiscountId,
        providerSyncError: null,
      })
      .where(eq(billingDiscountAward.id, award.id));
  }
  return null;
}

async function notifyAccessChanged(
  database: Database,
  organizationId: string,
  previous: PreviousEntitlementSnapshot | undefined,
  subscription: Subscription,
): Promise<void> {
  if (!previous?.status || previous.status === subscription.status) return;
  await dispatchEssentialBillingNotice(database, {
    organizationId,
    idempotencyKey: `billing:reconcile:${organizationId}:${subscription.id}:${subscription.status}:${subscription.currentPeriodEnd}`,
    subject: 'Docket Pro access changed',
    text: `Stripe reconciliation changed Docket Pro from ${previous.status} to ${subscription.status}. Billing settings show the current access state and next action.`,
    ...(subscription.status === 'past_due' || subscription.status === 'canceled'
      ? { urgent: true }
      : {}),
  }).catch(() => undefined);
}

async function notifyGraceExpired(
  database: Database,
  organizationId: string,
  previous: PreviousEntitlementSnapshot | undefined,
  subscription: Subscription,
  now: Date,
): Promise<void> {
  if (
    previous?.status !== 'past_due' ||
    !previous.graceEndsAt ||
    previous.graceEndsAt > now ||
    subscription.status !== 'past_due'
  ) {
    return;
  }
  await dispatchEssentialBillingNotice(database, {
    organizationId,
    idempotencyKey: `billing:grace-expired:${organizationId}:${previous.graceEndsAt.toISOString()}`,
    subject: 'Shared work is now read-only',
    text: 'The payment recovery period ended. Shared work is now read-only. An administrator can update the payment method to restore editing. Docket has not deleted workspace data.',
    urgent: true,
  }).catch(() => undefined);
}

async function recordReconciliation(
  database: Database,
  input: RecordReconciliationInput,
): Promise<void> {
  const { organizationId, now, status, payload, lastError } = input;
  const completedAt = status === 'succeeded' ? now : null;
  const nextAttemptAt = status === 'failed' ? new Date(now.getTime() + 15 * 60 * 1000) : null;
  await database
    .insert(billingProviderSync)
    .values({
      organizationId,
      operation: 'reconcile_billing',
      status,
      idempotencyKey: `billing-reconcile:${organizationId}`,
      attempts: 1,
      payload,
      lastError,
      completedAt,
      nextAttemptAt,
    })
    .onConflictDoUpdate({
      target: billingProviderSync.idempotencyKey,
      set: {
        status,
        attempts: 1,
        payload,
        lastError,
        completedAt,
        nextAttemptAt,
        updatedAt: now,
      },
    });
}

function reconciliationEvent(
  organizationId: string,
  subscription: Subscription,
  now: Date,
): Parameters<typeof applyBillingEvent>[1] {
  return {
    id: `reconcile:${organizationId}:${now.toISOString()}`,
    type: 'subscription.updated' as const,
    referenceId: organizationId,
    subscription,
    createdAt: now.toISOString(),
  };
}
