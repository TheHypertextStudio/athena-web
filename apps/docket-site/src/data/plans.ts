import {
  BILLING_FAQ,
  buildTeamsMailto,
  FEATURE_COMPARISON,
  PLAN_TIERS as CANONICAL_PLAN_TIERS,
  type ComparisonRow,
  type FaqItem,
  type PlanTierCard,
} from '@docket/billing/catalog';

export { BILLING_FAQ, FEATURE_COMPARISON, type ComparisonRow, type FaqItem };

/** Marketing pricing card derived from the canonical `@docket/billing/catalog` plan definition. */
export interface PlanTier extends Omit<PlanTierCard, 'priceUnit' | 'homeCtaHref' | 'homeCtaStyle'> {
  readonly priceUnit: string;
  readonly homeCtaHref: 'app' | 'billing' | 'teams-mail';
  readonly ctaVariant: 'primary' | 'secondary';
}

/** Mailto link for Docket for Teams pricing inquiries. */
export const TEAMS_MAILTO = buildTeamsMailto();

/** Published pricing tiers for Docket Free, Pro, and Teams derived from `@docket/billing/catalog`. */
export const PLAN_TIERS: readonly PlanTier[] = CANONICAL_PLAN_TIERS.map((tier) => ({
  ...tier,
  priceUnit: tier.priceUnit ?? 'forever, personal workspace',
  homeCtaLabel: tier.ctaLabel,
  homeCtaHref: tier.ctaHref,
  ctaVariant: tier.id === 'pro' ? 'primary' : 'secondary',
}));
