/** Marketing metadata and call-to-action routing for a Docket pricing tier. */
export interface PlanTier {
  id: 'free' | 'pro' | 'teams';
  name: string;
  icon: 'user' | 'layers' | 'users';
  price: string;
  priceUnit: string;
  summary: string;
  homeSummary: string;
  features: readonly string[];
  ctaLabel: string;
  homeCtaLabel: string;
  ctaHref: 'app' | 'billing' | 'teams-mail';
  homeCtaHref: 'app' | 'billing' | 'teams-mail';
  ctaVariant: 'primary' | 'secondary';
}

/** One capability row comparing Free, Pro, and Teams plans. */
export interface ComparisonRow {
  capability: string;
  detail: string;
  free: string;
  pro: string;
  teams: string;
}

/** Question-and-answer pair shown in the billing FAQ section. */
export interface FaqItem {
  question: string;
  answer: string;
}

/** Mailto link for Docket for Teams pricing inquiries. */
export const TEAMS_MAILTO = 'mailto:support@clearthedocket.com?subject=Docket%20for%20Teams';

/** Published pricing tiers for Docket Free, Pro, and Teams. */
export const PLAN_TIERS: readonly PlanTier[] = [
  {
    id: 'free',
    name: 'Docket',
    icon: 'user',
    price: 'Free',
    priceUnit: 'forever, personal workspace',
    summary: 'One personal workspace for planning your day, projects, and time tracking.',
    homeSummary: 'One personal workspace for daily planning, layered calendars, and time tracking.',
    features: [
      'Unlimited tasks, projects, cycles, and templates',
      'Daily planner with schedule proposals around calendar events',
      'Layered Google Calendar views and native time blocks',
      'Web app, Android Open Beta, and workspace export',
    ],
    ctaLabel: 'Get started',
    homeCtaLabel: 'Get started',
    ctaHref: 'app',
    homeCtaHref: 'app',
    ctaVariant: 'secondary',
  },
  {
    id: 'pro',
    name: 'Docket Pro',
    icon: 'layers',
    price: '$8',
    priceUnit: 'per month',
    summary:
      'For individuals replacing brittle templates with integrations, connected assistants, and Athena once ready.',
    homeSummary:
      'Personal integrations, connected coding assistants, and Athena once ready, with a 14-day free trial.',
    features: [
      'Everything in Free for your personal workspace',
      'GitHub, Linear, and Notion personal integrations',
      'Connected coding and planning assistants with review and undo',
      'Athena early access (waitlist-gated today, included once ready)',
    ],
    ctaLabel: 'Start 14-day trial',
    homeCtaLabel: 'Start 14-day trial',
    ctaHref: 'billing',
    homeCtaHref: 'billing',
    ctaVariant: 'primary',
  },
  {
    id: 'teams',
    name: 'Docket for Teams',
    icon: 'users',
    price: 'From $29',
    priceUnit: 'per month for up to 10 people',
    summary:
      'Shared organizations, team permissions, and coordinated schedules, scaling in flat bands by organization size.',
    homeSummary:
      'Shared organizations, teams, role permissions, and organization-wide integrations.',
    features: [
      'Shared organizations, teams, and role-based permissions',
      'Custom workflow terminology and team presets',
      'People schedule comparison across shared calendar layers',
      'Organization-wide integrations and Athena once ready',
    ],
    ctaLabel: 'Contact us',
    homeCtaLabel: 'Contact us',
    ctaHref: 'teams-mail',
    homeCtaHref: 'teams-mail',
    ctaVariant: 'secondary',
  },
];

/** Feature matrix comparing Docket plans on the pricing page. */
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
    teams: 'Included + team schedule lanes',
  },
  {
    capability: 'Projects, cycles, and templates',
    detail:
      'Projects, milestones, programs, initiatives, dependencies, and reusable multi-item templates with repeat schedules.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included + team presets',
  },
  {
    capability: 'Time tracking and apps',
    detail:
      'Live task timers, exact-time entries, and continuous sync across the Web app and Android Open Beta.',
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
    teams: 'Shared organizations',
  },
  {
    capability: 'Athena chief of staff',
    detail:
      'Morning briefings, priority calls, and approval-gated follow-ups. Waitlist-gated today and included with Pro and Teams once ready.',
    free: '—',
    pro: 'Waitlist today; included once ready',
    teams: 'Waitlist today; included once ready',
  },
  {
    capability: 'Workspaces, teams, and permissions',
    detail:
      'Multiple shared workspaces, role-based access control, and review gates for collaborators and assistants.',
    free: '1 personal workspace',
    pro: '1 personal workspace',
    teams: 'Unlimited shared workspaces',
  },
  {
    capability: 'Workspace data export',
    detail: 'Export all workspace records anytime.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included',
  },
];

/** Frequently asked billing questions displayed below the plan comparison. */
export const BILLING_FAQ: readonly FaqItem[] = [
  {
    question: 'How is Docket for Teams priced?',
    answer:
      'Docket for Teams starts at $29 a month for organizations up to 10 people and scales in flat organization-size bands as your team grows. Contact support@clearthedocket.com for larger teams.',
  },
  {
    question: 'Is Athena available immediately on Docket Pro?',
    answer:
      'Athena is waitlist-gated today while we roll out invites. Once ready, Athena is included with Docket Pro and Docket for Teams at no extra subscription fee.',
  },
  {
    question: 'Can I try Docket Pro before paying?',
    answer:
      'Yes. Docket Pro includes a 14-day free trial so you can evaluate integrations and connected assistants on real work.',
  },
  {
    question: 'Can I switch plans or export my data later?',
    answer:
      'Yes. Upgrade, change plans, or export all workspace records anytime without losing your history.',
  },
  {
    question: 'Do you offer student and nonprofit pricing?',
    answer:
      'Yes. Eligible students get 50% off Docket Pro ($4 a month), and eligible nonprofits get 50% off Docket for Teams.',
  },
];
