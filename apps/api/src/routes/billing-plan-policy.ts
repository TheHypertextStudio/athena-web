/**
 * `@docket/api` — workspace billing plan policy, Stripe price resolution, and checkout redirect validation.
 */
import {
  BILLING_CURRENCY,
  BILLING_INTERVAL,
  DOCKET_PRO_MONTHLY_LOOKUP_KEY,
  DOCKET_PRO_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
  getPaidPlan,
  getPlanForWorkspace,
  type PaidPlanDefinition,
  type PaidPlanKey,
} from '@docket/billing/catalog';
import { isProductKey } from '@docket/billing/contracts';
import type { organizationProductEntitlement } from '@docket/db';
import { z } from 'zod';

import { isTrustedOrigin, resolveTrustedOrigins } from '../cors';
import { env } from '../env';
import { ConflictError } from '../error';

/** Structured list-price schema derived directly from `@docket/billing/catalog`. */
export const BillingListPriceOut = z.object({
  amount: z.union([
    z.literal(DOCKET_PRO_MONTHLY_PRICE_CENTS),
    z.literal(DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS),
  ]),
  currency: z.literal(BILLING_CURRENCY),
  interval: z.literal(BILLING_INTERVAL),
});

/** List-price response value. */
export type BillingListPriceOut = z.infer<typeof BillingListPriceOut>;

/** True when `value` is a same-origin path or an absolute URL under configured trusted origins. */
export function isAllowedReturnTo(value: string): boolean {
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  if (value.startsWith('//')) return false;
  return isTrustedOrigin(value, resolveTrustedOrigins(env));
}

/** Resolve the configured Stripe price id or lookup key for one paid Docket plan. */
export function priceKeyForPlan(planKey: PaidPlanKey): string {
  if (planKey === 'docket_teams') {
    return (
      env.STRIPE_PRICE_DOCKET_TEAMS ??
      env.DOCKET_PRICE_LOOKUP_DOCKET_TEAMS ??
      DOCKET_TEAMS_MONTHLY_LOOKUP_KEY
    );
  }
  return (
    env.STRIPE_PRICE_DOCKET_PRO ??
    env.DOCKET_PRICE_LOOKUP_DOCKET_PRO ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- One-release compatibility for the former Docket Team configuration.
    env.STRIPE_PRICE_TEAM ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- One-release compatibility for the former Docket Team configuration.
    env.DOCKET_PRICE_LOOKUP_TEAM ??
    DOCKET_PRO_MONTHLY_LOOKUP_KEY
  );
}

/** Resolve the list price for a workspace, preserving grandfathered active products when present. */
export function summaryListPrice(
  isPersonal: boolean,
  products: readonly (typeof organizationProductEntitlement.$inferSelect)[],
): BillingListPriceOut {
  const owned = products.find((row) => row.status !== 'canceled' && isProductKey(row.productKey));
  const plan =
    owned && isProductKey(owned.productKey)
      ? getPaidPlan(owned.productKey)
      : getPlanForWorkspace(isPersonal);
  const amount =
    plan.key === 'docket_teams'
      ? DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS
      : DOCKET_PRO_MONTHLY_PRICE_CENTS;
  return {
    amount,
    currency: BILLING_CURRENCY,
    interval: BILLING_INTERVAL,
  };
}

/** Resolve and validate the checkout SKU for a workspace. */
export function resolveCheckoutPlan(
  isPersonal: boolean,
  requestedPlanKey: PaidPlanKey | undefined,
): PaidPlanDefinition {
  const expected = getPlanForWorkspace(isPersonal);
  if (requestedPlanKey && requestedPlanKey !== expected.key) {
    throw new ConflictError(
      isPersonal
        ? 'Docket for Teams applies only to shared organizations'
        : 'Docket Pro applies only to personal workspaces; shared organizations use Docket for Teams',
    );
  }
  return expected;
}

/** Build an absolute app URL for the given path (checkout success/cancel defaults). */
export function appUrl(path: string): string {
  return `${env.WEB_URL.replace(/\/+$/, '')}${path}`;
}
