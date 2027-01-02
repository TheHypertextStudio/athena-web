import {
  BILLING_FAQ as CANONICAL_BILLING_FAQ,
  buildTeamsMailto,
  DISCOUNT_PROGRAMS,
  FEATURE_COMPARISON as CANONICAL_FEATURE_COMPARISON,
  PLAN_CATALOG,
  PLAN_TIERS as CANONICAL_PLAN_TIERS,
  type ComparisonRow,
  type FaqItem,
  type PlanTierCard,
} from '@docket/billing/catalog';
import { siteEnv } from 'virtual:marketing-env';

export { DISCOUNT_PROGRAMS, PLAN_CATALOG, type ComparisonRow, type FaqItem };

/** Formatted Docket Pro list price derived from `@docket/billing/catalog`. */
export const PRO_PRICE = PLAN_CATALOG.docket_pro.priceDisplay;
/** Trial length in days for Docket Pro. */
export const PRO_TRIAL_DAYS = PLAN_CATALOG.docket_pro.trialDays;
/** Starting monthly price display for Docket for Teams without the leading `From ` prefix. */
export const TEAMS_BASE_PRICE = PLAN_CATALOG.docket_teams.priceDisplay.replace(/^From\s+/i, '');
/** Number of workspace members included in the Docket for Teams base price. */
export const TEAMS_INCLUDED_MEMBERS = PLAN_CATALOG.docket_teams.includedMembers ?? 10;
/** Percentage discount offered to eligible students. */
export const STUDENT_DISCOUNT_PERCENT = DISCOUNT_PROGRAMS.student.percentOff;
/** Formatted discounted Docket Pro price for eligible students. */
export const STUDENT_PRO_PRICE = DISCOUNT_PROGRAMS.student.formattedDiscountedPrice;
/** Percentage discount offered to eligible nonprofits. */
export const NONPROFIT_DISCOUNT_PERCENT = DISCOUNT_PROGRAMS.nonprofit.percentOff;
/** Formatted discounted Docket for Teams price for eligible nonprofits. */
export const NONPROFIT_TEAMS_PRICE = DISCOUNT_PROGRAMS.nonprofit.formattedDiscountedPrice;

/** Marketing pricing card derived from the canonical `@docket/billing/catalog` plan definition. */
export interface PlanTier extends Omit<PlanTierCard, 'priceUnit' | 'homeCtaHref' | 'homeCtaStyle'> {
  readonly priceUnit: string;
  readonly homeCtaHref: 'app' | 'billing' | 'teams-mail';
  readonly ctaVariant: 'primary' | 'secondary';
}

/** Mailto link for Docket for Teams pricing inquiries. */
export const TEAMS_MAILTO = buildTeamsMailto();

/** Published pricing tiers for Docket Free, Pro, and Teams derived from `@docket/billing/catalog`. */
export const PLAN_TIERS: readonly PlanTier[] = CANONICAL_PLAN_TIERS.map(toPlanTier);

/** Feature comparison matrix filtered according to `siteEnv.athenaEnabled`. */
export const FEATURE_COMPARISON: readonly ComparisonRow[] = siteEnv.athenaEnabled
  ? CANONICAL_FEATURE_COMPARISON
  : CANONICAL_FEATURE_COMPARISON.filter((row) => row.capability !== 'Athena');

/** Billing FAQ entries adjusted according to `siteEnv.athenaEnabled`. */
export const BILLING_FAQ: readonly FaqItem[] = siteEnv.athenaEnabled
  ? CANONICAL_BILLING_FAQ
  : CANONICAL_BILLING_FAQ.map(stripAthenaFromFaq);

function toPlanTier(tier: PlanTierCard): PlanTier {
  const base: PlanTier = {
    ...tier,
    priceUnit: tier.priceUnit ?? 'forever, personal workspace',
    homeCtaLabel: tier.ctaLabel,
    homeCtaHref: tier.ctaHref,
    ctaVariant: tier.id === 'pro' ? 'primary' : 'secondary',
  };
  if (siteEnv.athenaEnabled) return base;
  if (tier.id === 'pro') {
    return {
      ...base,
      summary: 'For individuals connecting GitHub, Linear, Notion, and coding assistants.',
      homeSummary: `Personal integrations and connected coding assistants, with a ${String(PRO_TRIAL_DAYS)}-day free trial.`,
      features: [
        ...tier.features.filter((feature) => !/\bathena\b/i.test(feature)),
        `${String(PRO_TRIAL_DAYS)}-day free trial before monthly billing starts`,
      ],
    };
  }
  if (tier.id === 'teams') {
    return {
      ...base,
      features: tier.features.map((feature) =>
        feature.replace(
          'Organization-wide integrations, agent controls, and Athena included at launch',
          'Organization-wide integrations and agent controls',
        ),
      ),
    };
  }
  return base;
}

function stripAthenaFromFaq(item: FaqItem): FaqItem {
  return {
    ...item,
    answer: item.answer.replace(
      /\s*Athena is open by invite during early access and will be included at launch\./i,
      '',
    ),
  };
}
