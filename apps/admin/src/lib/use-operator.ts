'use client';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, STALE, useApiQuery } from '@/lib/query';

/** One operator tier, as `GET /admin/session` reports it. */
type StaffTier = 'support' | 'finance' | 'superadmin';

/** Human-readable names for each tier, used wherever the console states who you are. */
const TIER_LABEL: Readonly<Record<StaffTier, string>> = {
  support: 'Support',
  finance: 'Finance',
  superadmin: 'Superadmin',
};

/** The calling operator's identity. */
export interface Operator {
  /** The operator tier, or `null` while the read has not resolved. */
  readonly tier: StaffTier | null;
  /** The tier's display name, or `null` while the read has not resolved. */
  readonly tierLabel: string | null;
  /** The `staff_user` record id, or `null` while unresolved. */
  readonly staffUserId: string | null;
  /** The underlying `user` account id, or `null` while unresolved. */
  readonly userId: string | null;
}

/** The calling operator's staff record. */
const operatorDef = apiQueryOptions(
  queryKeys.session(),
  () => api.admin.session.$get(),
  'Could not confirm your operator access.',
  { staleTime: STALE.static },
);

/**
 * Read the signed-in operator's staff identity and tier.
 *
 * @returns the operator's tier, label, and account identifiers.
 */
export function useOperator(): Operator {
  const { data } = useApiQuery(operatorDef);
  const tier = data?.role ?? null;

  return {
    tier,
    tierLabel: tier ? TIER_LABEL[tier] : null,
    staffUserId: data?.staffUserId ?? null,
    userId: data?.userId ?? null,
  };
}
