/**
 * `@docket/api` — shared database queries, serialization, and Stripe key helpers
 * for admin billing submodules.
 *
 * Consumed by `state-and-trial.ts`, `partner-awards-service.ts`, and `exemptions-service.ts`.
 * Imports only leaf `schemas.ts` within this directory.
 */
import { DOCKET_PRO_MONTHLY_LOOKUP_KEY } from '@docket/billing/catalog';
import type { Subscription } from '@docket/billing/contracts';
import { billingDiscountAward, db } from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import { env } from '../../env';
import { ConflictError } from '../../error';
import { hasSqlState } from '../../lib/sql-state';
import type { AdminDiscountAwardOut } from '../admin-discount-routes';

import type { PartnerDiscountPreviewBody } from './schemas';

/** The Postgres SQLSTATE for a unique-constraint (including unique-index) violation. */
const UNIQUE_VIOLATION_CODE = '23505';

/** Row type for `billing_discount_award` records. */
export type BillingDiscountAwardRow = typeof billingDiscountAward.$inferSelect;

/** Input type for partner award preview parameters. */
export type PartnerDiscountPreviewInput = z.infer<typeof PartnerDiscountPreviewBody>;

/**
 * Determine whether a thrown error is a Postgres unique-constraint violation (SQLSTATE 23505).
 *
 * @param err - Caught error value from a database insert or transaction.
 * @returns True when the underlying error reports SQLSTATE `23505`.
 */
export function isUniqueViolation(err: unknown): boolean {
  return hasSqlState(err, UNIQUE_VIOLATION_CODE);
}

/**
 * Resolve the configured Docket Pro price id or lookup key.
 *
 * @returns Stripe price id or lookup key for Docket Pro.
 */
export function docketProPriceKey(): string {
  return (
    env.STRIPE_PRICE_DOCKET_PRO ??
    env.DOCKET_PRICE_LOOKUP_DOCKET_PRO ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility for the former Docket Team configuration.
    env.STRIPE_PRICE_TEAM ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility for the former Docket Team configuration.
    env.DOCKET_PRICE_LOOKUP_TEAM ??
    DOCKET_PRO_MONTHLY_LOOKUP_KEY
  );
}

/**
 * Convert a discount award row into the admin finance response shape.
 *
 * @param award - Row from `billing_discount_award`.
 * @returns Serialized discount award DTO payload.
 */
export function partnerAwardOut(
  award: BillingDiscountAwardRow,
): z.input<typeof AdminDiscountAwardOut> {
  return {
    id: award.id,
    organizationId: award.organizationId,
    applicationId: award.applicationId,
    programKey: award.programKey,
    percentOff: award.percentOff,
    status: award.status,
    startsAt: award.startsAt.toISOString(),
    endsAt: award.endsAt.toISOString(),
    reviewAt: award.reviewAt.toISOString(),
    reason: award.reason,
    providerCouponId: award.providerCouponId,
    providerDiscountId: award.providerDiscountId,
  };
}

/**
 * Produce a stable provider snapshot key for partner preview confirmation.
 *
 * @param subscription - Current Stripe subscription snapshot, or null when none exists.
 * @returns Deterministic JSON string capturing subscription identity and discounts, or null.
 */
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
 * Find the active or in-flight discount award that blocks stacking or represents a retry.
 *
 * @param organizationId - Target organization identifier.
 * @returns Matching `billing_discount_award` row, if one exists.
 */
export async function loadCurrentAward(
  organizationId: string,
): Promise<BillingDiscountAwardRow | undefined> {
  const [current] = await db
    .select()
    .from(billingDiscountAward)
    .where(
      and(
        eq(billingDiscountAward.organizationId, organizationId),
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
  return current;
}

/**
 * Check whether an existing `provider_failed` award matches the current grant input for retry.
 *
 * @param current - Existing blocking award row, if any.
 * @param input - Requested partner discount award fields.
 * @returns True when `current` is a `provider_failed` award with identical terms.
 */
export function isRetryingPartnerAward(
  current: BillingDiscountAwardRow | undefined,
  input: PartnerDiscountPreviewInput,
): boolean {
  return (
    current?.status === 'provider_failed' &&
    current.percentOff === input.percentOff &&
    current.endsAt.getTime() === new Date(input.endsAt).getTime() &&
    current.reason === input.reason
  );
}

/**
 * Refuse a second award while permitting an exact provider-failure retry.
 *
 * @param current - Existing blocking award row, if any.
 * @param input - Requested partner discount award fields.
 * @throws {ConflictError} When another award already occupies the organization.
 */
export function assertPartnerAwardAvailable(
  current: BillingDiscountAwardRow | undefined,
  input: PartnerDiscountPreviewInput,
): void {
  if (current && !isRetryingPartnerAward(current, input)) {
    throw new ConflictError(
      'This workspace already has a discount award',
      'discount_award_conflict',
    );
  }
}
