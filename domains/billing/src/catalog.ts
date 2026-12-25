/**
 * `@docket/billing/catalog` — single canonical source of truth for Docket plans,
 * pricing, discounts, trial lengths, feature comparisons, and Athena entitlement state.
 *
 * @remarks
 * Intentionally dependency-free (no Node, Drizzle, or Stripe imports) so marketing sites,
 * the product web app, the Hono API, and billing services all consume the exact same
 * definitions without duplicating prices, trial lengths, or plan rules.
 */

/** Stable identifiers for every published Docket plan, including free baseline access. */
export const PLAN_KEYS = ['docket_free', 'docket_pro', 'docket_teams'] as const;

/** A stable key for any published Docket plan. */
export type PlanKey = (typeof PLAN_KEYS)[number];

/** Stable identifiers for billable paid Docket products. */
export const PAID_PLAN_KEYS = ['docket_pro', 'docket_teams'] as const;

/** A stable key for a paid Docket product. */
export type PaidPlanKey = (typeof PAID_PLAN_KEYS)[number];

/** Short marketing tier identifiers corresponding 1-to-1 with {@link PLAN_KEYS}. */
export const MARKETING_TIER_IDS = ['free', 'pro', 'teams'] as const;

/** Short tier identifier used on public pricing surfaces. */
export type MarketingTierId = (typeof MARKETING_TIER_IDS)[number];

/** Public discount program keys offered by Docket. */
export const DISCOUNT_PROGRAM_KEYS = ['student', 'nonprofit'] as const;

/** Public discount program identifier. */
export type DiscountProgramKey = (typeof DISCOUNT_PROGRAM_KEYS)[number];

/** Canonical billing currency across published plans. */
export const BILLING_CURRENCY = 'usd' as const;

/** Canonical billing currency type. */
export type BillingCurrency = typeof BILLING_CURRENCY;

/** Canonical billing cadence across published plans. */
export const BILLING_INTERVAL = 'month' as const;

/** Canonical billing cadence type. */
export type BillingInterval = typeof BILLING_INTERVAL;

/** Standard free-trial length in calendar days. */
export const DEFAULT_TRIAL_DAYS = 14 as const;

/** Docket Pro monthly list price in USD minor units (cents). */
export const DOCKET_PRO_MONTHLY_PRICE_CENTS = 800 as const;

/** Docket for Teams starting monthly list price in USD minor units (cents). */
export const DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS = 2900 as const;

/** Member cap included in the entry Docket for Teams flat band. */
export const DOCKET_TEAMS_INCLUDED_MEMBERS = 10 as const;

/** Stable Stripe price lookup key for Docket Pro monthly billing. */
export const DOCKET_PRO_MONTHLY_LOOKUP_KEY = 'docket_pro_monthly' as const;

/** Stable Stripe price lookup key for Docket for Teams base monthly billing. */
export const DOCKET_TEAMS_MONTHLY_LOOKUP_KEY = 'docket_teams_monthly' as const;

/** Percentage discount granted to verified students on Docket Pro. */
export const STUDENT_DISCOUNT_PERCENT_OFF = 50 as const;

/** Percentage discount granted to verified nonprofits on Docket for Teams. */
export const NONPROFIT_DISCOUNT_PERCENT_OFF = 50 as const;

/** Months between recurring eligibility reviews for approved public discounts. */
export const DISCOUNT_REVIEW_MONTHS = 12 as const;

/** Default public support email used by catalog link helpers when no override is passed. */
export const DEFAULT_BILLING_SUPPORT_EMAIL = 'support@clearthedocket.com' as const;

/** Map from short marketing tier id to canonical {@link PlanKey}. */
export const MARKETING_TIER_TO_PLAN_KEY: Readonly<Record<MarketingTierId, PlanKey>> = {
  free: 'docket_free',
  pro: 'docket_pro',
  teams: 'docket_teams',
};

/** Release state of Athena entitlement on a plan. */
export type AthenaEntitlementState = 'not_included' | 'included_waitlist_gated';

/** Canonical Athena availability metadata for one plan. */
export interface PlanAthenaEntitlement {
  /** Whether the plan entitles the workspace to Athena when available. */
  readonly included: boolean;
  /** Current launch-gate status for Athena access. */
  readonly status: AthenaEntitlementState;
  /** Plain-language explanation of Athena access on this plan. */
  readonly summary: string;
  /** Compact cell value for the feature comparison matrix. */
  readonly matrixLabel: string;
}

/** Structured list price for one plan. */
export interface PlanListPrice {
  /** Monthly price in USD minor units (cents). Zero for the free plan. */
  readonly amount: number;
  /** Lowercase ISO-4217 currency code. */
  readonly currency: BillingCurrency;
  /** Recurring billing interval. */
  readonly interval: BillingInterval;
  /** True when the price represents the entry tier of a banded pricing model. */
  readonly isStartingAt: boolean;
  /** Maximum members included at this entry band, or `null` when workspace-flat. */
  readonly includedMembers: number | null;
}

/** Canonical pricing and capability definition for a published Docket plan. */
export interface PlanDefinition<K extends PlanKey = PlanKey> {
  /** Stable plan identifier (`docket_free`, `docket_pro`, `docket_teams`). */
  readonly key: K;
  /** Short marketing tier identifier (`free`, `pro`, `teams`). */
  readonly tierId: MarketingTierId;
  /** Customer-facing plan name. */
  readonly name: string;
  /** Icon token used by marketing pricing cards. */
  readonly icon: 'user' | 'layers' | 'users';
  /** Whether this plan targets personal workspaces or shared organizations. */
  readonly workspaceScope: 'personal' | 'shared';
  /** Maximum personal workspaces covered, or `null` for shared-org plans. */
  readonly maxPersonalWorkspaces: number | null;
  /** Whether the plan supports unlimited shared organizations and workspaces. */
  readonly unlimitedSharedWorkspaces: boolean;
  /** Whether the plan is a paid SKU. */
  readonly paid: boolean;
  /** Default Stripe lookup key, or `null` for the free plan. */
  readonly stripeLookupKey: string | null;
  /** Monthly price in USD cents (base band for `docket_teams`). */
  readonly monthlyPriceCents: number;
  /** Structured list-price metadata used by API summaries and UI formatters. */
  readonly listPrice: PlanListPrice;
  /** Formatted display price (`Free`, `$8`, `From $29`). */
  readonly priceDisplay: string;
  /** Optional cadence subtitle shown beneath the display price. */
  readonly priceUnit: string | undefined;
  /** Free-trial length in days (`0` when no trial applies). */
  readonly trialDays: number;
  /** Pricing model descriptor. */
  readonly pricingModel: 'free' | 'flat_monthly' | 'org_size_bands';
  /** Member allowance in the entry band, or `null` when single-user personal. */
  readonly includedMembers: number | null;
  /** Public discount program applicable to this plan, if any. */
  readonly discountProgramKey: DiscountProgramKey | null;
  /** Athena entitlement metadata for this plan. */
  readonly athena: PlanAthenaEntitlement;
  /** Full pricing-page card summary. */
  readonly summary: string;
  /** Concise homepage pricing summary. */
  readonly homeSummary: string;
  /** Bullet list of headline capabilities included in this plan. */
  readonly features: readonly string[];
  /** Primary CTA label on the pricing page. */
  readonly ctaLabel: string;
  /** Primary CTA label on the homepage overview. */
  readonly homeCtaLabel: string;
  /** Logical link target for the pricing-page CTA. */
  readonly ctaHref: 'app' | 'billing' | 'teams-mail';
  /** Logical link target for the homepage CTA. */
  readonly homeCtaHref: 'app' | 'pricing' | 'teams-mail';
  /** Presentation style for the homepage CTA. */
  readonly homeCtaStyle: 'button' | 'text-link';
}

/** Narrowed plan definition for paid SKUs (`docket_pro` and `docket_teams`). */
export interface PaidPlanDefinition<K extends PaidPlanKey = PaidPlanKey> extends PlanDefinition<K> {
  readonly paid: true;
  readonly stripeLookupKey: string;
}

/** Public discount program metadata derived from canonical plan pricing. */
export interface DiscountProgramDefinition {
  /** Stable program key (`student` or `nonprofit`). */
  readonly key: DiscountProgramKey;
  /** Human-readable program name. */
  readonly name: string;
  /** Paid plan SKU this program discounts. */
  readonly applicablePlanKey: PaidPlanKey;
  /** Workspace type eligible for this program. */
  readonly workspaceScope: 'personal' | 'shared';
  /** Percentage discount off the monthly list price. */
  readonly percentOff: number;
  /** Months before recurring eligibility review. */
  readonly reviewMonths: number;
  /** Discounted monthly price in USD cents (base band for Teams). */
  readonly discountedMonthlyPriceCents: number;
  /** Formatted discounted monthly price (e.g. `$4`, `$14.50`). */
  readonly formattedDiscountedPrice: string;
  /** Short customer-facing summary of eligibility and pricing. */
  readonly summary: string;
  /** Eligibility terms shown in billing settings. */
  readonly terms: string;
}

/** Marketing-compatible pricing card shape matching `apps/docket-site` and `apps/web`. */
export interface PlanTierCard {
  /** Short marketing tier identifier. */
  readonly id: MarketingTierId;
  /** Canonical billing plan key. */
  readonly planKey: PlanKey;
  /** Customer-facing plan name. */
  readonly name: string;
  /** Card icon identifier. */
  readonly icon: 'user' | 'layers' | 'users';
  /** Formatted price label (`Free`, `$8`, `From $29`). */
  readonly price: string;
  /** Optional cadence subtitle. */
  readonly priceUnit?: string;
  /** Monthly price in USD cents. */
  readonly monthlyPriceCents: number;
  /** Free-trial length in days. */
  readonly trialDays: number;
  /** Pricing page summary. */
  readonly summary: string;
  /** Homepage summary. */
  readonly homeSummary: string;
  /** Included feature highlights. */
  readonly features: readonly string[];
  /** Pricing page CTA label. */
  readonly ctaLabel: string;
  /** Homepage CTA label. */
  readonly homeCtaLabel: string;
  /** Pricing page CTA target key. */
  readonly ctaHref: 'app' | 'billing' | 'teams-mail';
  /** Homepage CTA target key. */
  readonly homeCtaHref: 'app' | 'pricing' | 'teams-mail';
  /** Homepage CTA visual style. */
  readonly homeCtaStyle: 'button' | 'text-link';
}

/** One capability row comparing Free, Pro, and Teams plans. */
export interface ComparisonRow {
  /** Capability group heading. */
  readonly capability: string;
  /** Supporting explanation of the capability. */
  readonly detail: string;
  /** Free plan availability label. */
  readonly free: string;
  /** Docket Pro availability label. */
  readonly pro: string;
  /** Docket for Teams availability label. */
  readonly teams: string;
}

/** Question-and-answer pair for billing and pricing FAQs. */
export interface FaqItem {
  /** Question text. */
  readonly question: string;
  /** Answer text derived from canonical pricing constants. */
  readonly answer: string;
}

/** Options for {@link buildBillingFaq}. */
export interface BuildBillingFaqOptions {
  /** Contact address shown for larger-team inquiries. Defaults to {@link DEFAULT_BILLING_SUPPORT_EMAIL}. */
  readonly supportEmail?: string;
}

/**
 * Format a USD minor-unit integer (cents) as a concise dollar string.
 *
 * Whole-dollar amounts omit trailing `.00` (`800` → `$8`, `2900` → `$29`), while
 * fractional-dollar amounts keep two decimal places (`1450` → `$14.50`).
 *
 * @param cents - Non-negative USD minor units.
 * @returns Formatted USD string such as `$0`, `$8`, `$14.50`, or `$29`.
 */
export function formatUsdCents(cents: number): string {
  const wholeDollars = cents % 100 === 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: wholeDollars ? 0 : 2,
    maximumFractionDigits: wholeDollars ? 0 : 2,
  }).format(cents / 100);
}

/**
 * Compute the discounted price in minor units for a base price and integer percent off.
 *
 * @param basePriceCents - Base monthly price in minor units.
 * @param percentOff - Discount percentage between 0 and 100.
 * @returns Discounted minor-unit amount rounded to the nearest cent.
 */
export function calculateDiscountedCents(basePriceCents: number, percentOff: number): number {
  return Math.round((basePriceCents * (100 - percentOff)) / 100);
}

const ATHENA_INCLUDED_WAITLIST_GATED: PlanAthenaEntitlement = {
  included: true,
  status: 'included_waitlist_gated',
  summary: 'Athena is included once ready (waitlist-gated for early access today).',
  matrixLabel: 'Included once ready (early access waitlist)',
};

const ATHENA_NOT_INCLUDED: PlanAthenaEntitlement = {
  included: false,
  status: 'not_included',
  summary: 'Athena is not included on free Docket.',
  matrixLabel: '—',
};

const FREE_PLAN: PlanDefinition<'docket_free'> = {
  key: 'docket_free',
  tierId: 'free',
  name: 'Docket',
  icon: 'user',
  workspaceScope: 'personal',
  maxPersonalWorkspaces: 1,
  unlimitedSharedWorkspaces: false,
  paid: false,
  stripeLookupKey: null,
  monthlyPriceCents: 0,
  listPrice: {
    amount: 0,
    currency: BILLING_CURRENCY,
    interval: BILLING_INTERVAL,
    isStartingAt: false,
    includedMembers: 1,
  },
  priceDisplay: 'Free',
  priceUnit: undefined,
  trialDays: 0,
  pricingModel: 'free',
  includedMembers: 1,
  discountProgramKey: null,
  athena: ATHENA_NOT_INCLUDED,
  summary: '1 personal workspace for daily planning, calendars, projects, and time tracking.',
  homeSummary: '1 personal workspace for daily planning, layered calendars, and time tracking.',
  features: [
    '1 personal workspace with unlimited tasks, projects, cycles, and templates',
    'Daily planning with schedule proposals around calendar events',
    'Layered Google Calendar views, native time blocks, and time tracking',
    'Web and Android apps plus full workspace data export',
  ],
  ctaLabel: 'Get started',
  homeCtaLabel: 'Get started',
  ctaHref: 'app',
  homeCtaHref: 'app',
  homeCtaStyle: 'button',
};

const PRO_PLAN: PaidPlanDefinition<'docket_pro'> = {
  key: 'docket_pro',
  tierId: 'pro',
  name: 'Docket Pro',
  icon: 'layers',
  workspaceScope: 'personal',
  maxPersonalWorkspaces: 1,
  unlimitedSharedWorkspaces: false,
  paid: true,
  stripeLookupKey: DOCKET_PRO_MONTHLY_LOOKUP_KEY,
  monthlyPriceCents: DOCKET_PRO_MONTHLY_PRICE_CENTS,
  listPrice: {
    amount: DOCKET_PRO_MONTHLY_PRICE_CENTS,
    currency: BILLING_CURRENCY,
    interval: BILLING_INTERVAL,
    isStartingAt: false,
    includedMembers: 1,
  },
  priceDisplay: formatUsdCents(DOCKET_PRO_MONTHLY_PRICE_CENTS),
  priceUnit: 'per month',
  trialDays: DEFAULT_TRIAL_DAYS,
  pricingModel: 'flat_monthly',
  includedMembers: 1,
  discountProgramKey: 'student',
  athena: ATHENA_INCLUDED_WAITLIST_GATED,
  summary:
    'For individuals replacing brittle templates with personal integrations, connected assistants, and Athena once ready.',
  homeSummary: `Personal integrations, connected coding assistants, and Athena once ready, with a ${String(DEFAULT_TRIAL_DAYS)}-day free trial.`,
  features: [
    'Everything in Free for your 1 personal workspace',
    'Personal GitHub, Linear, and Notion integrations',
    'Connected coding and planning assistants with review and undo',
    'Athena included once ready (waitlist-gated for early access today)',
  ],
  ctaLabel: `Start ${String(DEFAULT_TRIAL_DAYS)}-day trial`,
  homeCtaLabel: 'Compare all features',
  ctaHref: 'billing',
  homeCtaHref: 'pricing',
  homeCtaStyle: 'text-link',
};

const TEAMS_PLAN: PaidPlanDefinition<'docket_teams'> = {
  key: 'docket_teams',
  tierId: 'teams',
  name: 'Docket for Teams',
  icon: 'users',
  workspaceScope: 'shared',
  maxPersonalWorkspaces: null,
  unlimitedSharedWorkspaces: true,
  paid: true,
  stripeLookupKey: DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
  monthlyPriceCents: DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
  listPrice: {
    amount: DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
    currency: BILLING_CURRENCY,
    interval: BILLING_INTERVAL,
    isStartingAt: true,
    includedMembers: DOCKET_TEAMS_INCLUDED_MEMBERS,
  },
  priceDisplay: `From ${formatUsdCents(DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS)}`,
  priceUnit: `per month for up to ${String(DOCKET_TEAMS_INCLUDED_MEMBERS)} people`,
  trialDays: DEFAULT_TRIAL_DAYS,
  pricingModel: 'org_size_bands',
  includedMembers: DOCKET_TEAMS_INCLUDED_MEMBERS,
  discountProgramKey: 'nonprofit',
  athena: ATHENA_INCLUDED_WAITLIST_GATED,
  summary:
    'Unlimited shared organizations, team permissions, and coordinated schedules, scaling in flat bands by organization size.',
  homeSummary:
    'Unlimited shared organizations, teams, role permissions, and organization-wide integrations.',
  features: [
    'Unlimited shared organizations, teams, and role-based permissions',
    'Custom workflow terminology and team presets',
    'Shared calendar comparison across team schedule lanes',
    'Organization-wide integrations, agent controls, and Athena included once ready',
  ],
  ctaLabel: 'Contact us',
  homeCtaLabel: 'Contact us',
  ctaHref: 'teams-mail',
  homeCtaHref: 'teams-mail',
  homeCtaStyle: 'button',
};

/** Canonical map of all published Docket plans keyed by {@link PlanKey}. */
export const PLAN_CATALOG: {
  readonly docket_free: PlanDefinition<'docket_free'>;
  readonly docket_pro: PaidPlanDefinition<'docket_pro'>;
  readonly docket_teams: PaidPlanDefinition<'docket_teams'>;
} = {
  docket_free: FREE_PLAN,
  docket_pro: PRO_PLAN,
  docket_teams: TEAMS_PLAN,
};

/** Canonical map of paid Docket products keyed by {@link PaidPlanKey}. */
export const PAID_PLAN_CATALOG: {
  readonly docket_pro: PaidPlanDefinition<'docket_pro'>;
  readonly docket_teams: PaidPlanDefinition<'docket_teams'>;
} = {
  docket_pro: PRO_PLAN,
  docket_teams: TEAMS_PLAN,
};

/** Ordered list of all published Docket plans (Free, Pro, Teams). */
export const PLAN_LIST: readonly PlanDefinition[] = [FREE_PLAN, PRO_PLAN, TEAMS_PLAN];

/** Ordered list of paid Docket products (Pro, Teams). */
export const PAID_PLAN_LIST: readonly PaidPlanDefinition[] = [PRO_PLAN, TEAMS_PLAN];

const STUDENT_DISCOUNT_CENTS = calculateDiscountedCents(
  DOCKET_PRO_MONTHLY_PRICE_CENTS,
  STUDENT_DISCOUNT_PERCENT_OFF,
);
const NONPROFIT_DISCOUNT_CENTS = calculateDiscountedCents(
  DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
  NONPROFIT_DISCOUNT_PERCENT_OFF,
);

/** Canonical public discount programs derived from {@link PAID_PLAN_CATALOG}. */
export const DISCOUNT_PROGRAMS: Readonly<Record<DiscountProgramKey, DiscountProgramDefinition>> = {
  student: {
    key: 'student',
    name: 'Student',
    applicablePlanKey: 'docket_pro',
    workspaceScope: 'personal',
    percentOff: STUDENT_DISCOUNT_PERCENT_OFF,
    reviewMonths: DISCOUNT_REVIEW_MONTHS,
    discountedMonthlyPriceCents: STUDENT_DISCOUNT_CENTS,
    formattedDiscountedPrice: formatUsdCents(STUDENT_DISCOUNT_CENTS),
    summary: `${String(STUDENT_DISCOUNT_PERCENT_OFF)}% off ${PRO_PLAN.name} (${formatUsdCents(STUDENT_DISCOUNT_CENTS)}/mo) for verified students.`,
    terms: `Eligible students receive ${String(STUDENT_DISCOUNT_PERCENT_OFF)}% off ${PRO_PLAN.name} (${formatUsdCents(STUDENT_DISCOUNT_CENTS)} a month) on a personal workspace, reviewed every ${String(DISCOUNT_REVIEW_MONTHS)} months.`,
  },
  nonprofit: {
    key: 'nonprofit',
    name: 'Nonprofit',
    applicablePlanKey: 'docket_teams',
    workspaceScope: 'shared',
    percentOff: NONPROFIT_DISCOUNT_PERCENT_OFF,
    reviewMonths: DISCOUNT_REVIEW_MONTHS,
    discountedMonthlyPriceCents: NONPROFIT_DISCOUNT_CENTS,
    formattedDiscountedPrice: formatUsdCents(NONPROFIT_DISCOUNT_CENTS),
    summary: `${String(NONPROFIT_DISCOUNT_PERCENT_OFF)}% off ${TEAMS_PLAN.name} (from ${formatUsdCents(NONPROFIT_DISCOUNT_CENTS)}/mo) for verified nonprofits.`,
    terms: `Eligible nonprofit organizations receive ${String(NONPROFIT_DISCOUNT_PERCENT_OFF)}% off ${TEAMS_PLAN.name} (starting at ${formatUsdCents(NONPROFIT_DISCOUNT_CENTS)} a month), reviewed every ${String(DISCOUNT_REVIEW_MONTHS)} months.`,
  },
};

/** Published pricing card metadata consumed by marketing sites and app pricing views. */
export const PLAN_TIERS: readonly PlanTierCard[] = PLAN_LIST.map((plan) => ({
  id: plan.tierId,
  planKey: plan.key,
  name: plan.name,
  icon: plan.icon,
  price: plan.priceDisplay,
  ...(plan.priceUnit !== undefined ? { priceUnit: plan.priceUnit } : {}),
  monthlyPriceCents: plan.monthlyPriceCents,
  trialDays: plan.trialDays,
  summary: plan.summary,
  homeSummary: plan.homeSummary,
  features: plan.features,
  ctaLabel: plan.ctaLabel,
  homeCtaLabel: plan.homeCtaLabel,
  ctaHref: plan.ctaHref,
  homeCtaHref: plan.homeCtaHref,
  homeCtaStyle: plan.homeCtaStyle,
}));

/** Canonical feature matrix comparing Docket Free, Docket Pro, and Docket for Teams. */
export const FEATURE_COMPARISON: readonly ComparisonRow[] = [
  {
    capability: 'Daily planning and reviews',
    detail:
      'Proposed day schedules built from priority, estimates, and open calendar windows, with morning and evening reviews.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included',
  },
  {
    capability: 'Layered calendar and work schedules',
    detail:
      'Rolling date grid combining Google Calendar accounts, native focus blocks, and cycle-based work schedules.',
    free: 'Personal layers',
    pro: 'Personal layers',
    teams: 'Included + shared calendar comparison',
  },
  {
    capability: 'Projects, cycles, and templates',
    detail:
      'Projects, milestones, programs, initiatives, dependencies, and reusable multi-item templates with repeat schedules.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included + custom workflow terminology',
  },
  {
    capability: 'Time tracking and apps',
    detail:
      'Live task timers, exact-time entries, and continuous sync across Web and Android apps.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included',
  },
  {
    capability: 'External integrations',
    detail:
      'Connect GitHub, Linear, and Notion work items alongside your tasks and calendar context.',
    free: '—',
    pro: 'Personal accounts',
    teams: 'Organization-wide',
  },
  {
    capability: 'Connected assistants and API',
    detail:
      'Connect Claude Code, Codex, and custom tools under your workspace permissions, with review and undo.',
    free: '—',
    pro: 'Personal workspace',
    teams: 'Organization-wide agent controls',
  },
  {
    capability: 'Athena',
    detail:
      'Morning briefings, recommendations, approval-gated follow-ups, and voice workflows grounded in your plan.',
    free: FREE_PLAN.athena.matrixLabel,
    pro: PRO_PLAN.athena.matrixLabel,
    teams: TEAMS_PLAN.athena.matrixLabel,
  },
  {
    capability: 'Workspaces, teams, and permissions',
    detail:
      'Multiple shared organizations, role-based access control, and review gates for collaborators and agents.',
    free: '1 personal workspace',
    pro: '1 personal workspace',
    teams: 'Unlimited shared organizations',
  },
  {
    capability: 'Workspace data export',
    detail: 'Export your full workspace records anytime.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included',
  },
];

/**
 * Build a mailto URI for Docket for Teams inquiries using the provided support address.
 *
 * @param supportEmail - Support mailbox address. Defaults to {@link DEFAULT_BILLING_SUPPORT_EMAIL}.
 * @returns Mailto link targeting the configured support address.
 */
export function buildTeamsMailto(supportEmail: string = DEFAULT_BILLING_SUPPORT_EMAIL): string {
  return `mailto:${supportEmail}?subject=Docket%20for%20Teams`;
}

/**
 * Build the canonical billing FAQ entries using live catalog prices, trial length, and discounts.
 *
 * @param options - Optional support-email override for larger-team inquiries.
 * @returns Ordered list of billing FAQ items with zero duplicated pricing literals.
 */
export function buildBillingFaq(options: BuildBillingFaqOptions = {}): readonly FaqItem[] {
  const supportEmail = options.supportEmail ?? DEFAULT_BILLING_SUPPORT_EMAIL;
  const proPrice = formatUsdCents(PRO_PLAN.monthlyPriceCents);
  const teamsPrice = formatUsdCents(TEAMS_PLAN.monthlyPriceCents);
  const student = DISCOUNT_PROGRAMS.student;
  const nonprofit = DISCOUNT_PROGRAMS.nonprofit;

  return [
    {
      question: `How is ${TEAMS_PLAN.name} priced?`,
      answer: `${TEAMS_PLAN.name} starts at ${teamsPrice} a month for organizations up to ${String(DOCKET_TEAMS_INCLUDED_MEMBERS)} people and scales in flat organization-size bands as your team grows. Contact ${supportEmail} for larger teams.`,
    },
    {
      question: `Can I try ${PRO_PLAN.name} before paying?`,
      answer: `Yes. ${PRO_PLAN.name} (${proPrice} a month) includes a ${String(PRO_PLAN.trialDays)}-day free trial so you can evaluate personal integrations and connected assistants on real work. Athena is included once ready and is waitlist-gated for early access today.`,
    },
    {
      question: 'Can I switch plans or export my data later?',
      answer:
        'Yes. Upgrade, change plans, or export your workspace data anytime without losing your history. Canceling a paid plan never deletes your workspace data.',
    },
    {
      question: 'Do you offer student and nonprofit discounts?',
      answer: `Yes. Eligible students get ${String(student.percentOff)}% off ${PRO_PLAN.name} (${student.formattedDiscountedPrice} a month), and eligible nonprofits get ${String(nonprofit.percentOff)}% off ${TEAMS_PLAN.name} (starting at ${nonprofit.formattedDiscountedPrice} a month).`,
    },
  ];
}

/** Default canonical billing FAQ using {@link DEFAULT_BILLING_SUPPORT_EMAIL}. */
export const BILLING_FAQ: readonly FaqItem[] = buildBillingFaq();

/** True when a string names any published Docket plan key. */
export function isPlanKey(value: string): value is PlanKey {
  return PLAN_KEYS.some((key) => key === value);
}

/** True when a string names a billable paid Docket product key. */
export function isPaidPlanKey(value: string): value is PaidPlanKey {
  return PAID_PLAN_KEYS.some((key) => key === value);
}

/** Look up any published plan definition by {@link PlanKey}. */
export function getPlan(key: PlanKey): PlanDefinition {
  return PLAN_CATALOG[key];
}

/** Look up a paid product definition by {@link PaidPlanKey}. */
export function getPaidPlan(key: PaidPlanKey): PaidPlanDefinition {
  return PAID_PLAN_CATALOG[key];
}

/** Look up a plan definition by its short {@link MarketingTierId}. */
export function getPlanByMarketingTier(tierId: MarketingTierId): PlanDefinition {
  return PLAN_CATALOG[MARKETING_TIER_TO_PLAN_KEY[tierId]];
}

/** Return the paid plan corresponding to a personal workspace (`docket_pro`) or shared organization (`docket_teams`). */
export function getPlanForWorkspace(isPersonal: boolean): PaidPlanDefinition {
  return isPersonal ? PRO_PLAN : TEAMS_PLAN;
}

/** Look up a public discount program definition by {@link DiscountProgramKey}. */
export function getDiscountProgram(key: DiscountProgramKey): DiscountProgramDefinition {
  return DISCOUNT_PROGRAMS[key];
}

/** Return the public discount program applicable to a personal (`student`) or shared (`nonprofit`) workspace. */
export function getDiscountProgramForWorkspace(isPersonal: boolean): DiscountProgramDefinition {
  return isPersonal ? DISCOUNT_PROGRAMS.student : DISCOUNT_PROGRAMS.nonprofit;
}
