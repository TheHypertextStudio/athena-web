export interface PlanTier {
  id: 'free' | 'pro' | 'teams';
  name: string;
  icon: 'user' | 'layers' | 'users';
  price: string;
  priceUnit?: string;
  summary: string;
  homeSummary: string;
  features: readonly string[];
  ctaLabel: string;
  homeCtaLabel: string;
  ctaHref: 'app' | 'billing' | 'teams-mail';
  homeCtaHref: 'app' | 'pricing' | 'teams-mail';
  homeCtaStyle: 'button' | 'text-link';
}

export interface ComparisonRow {
  capability: string;
  detail: string;
  free: string;
  pro: string;
  teams: string;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const TEAMS_MAILTO = 'mailto:support@clearthedocket.com?subject=Docket%20for%20Teams';
export const BILLING_URL = 'https://clearthedocket.com/billing';

export const PLAN_TIERS: readonly PlanTier[] = [
  {
    id: 'free',
    name: 'Docket',
    icon: 'user',
    price: 'Free',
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
    homeCtaStyle: 'button',
  },
  {
    id: 'pro',
    name: 'Docket Pro',
    icon: 'layers',
    price: '$8',
    priceUnit: 'per month',
    summary:
      'For ambitious individuals replacing brittle templates with integrations, assistants, and Athena.',
    homeSummary:
      'Personal integrations, connected coding assistants, and Athena, with a 14-day free trial.',
    features: [
      'Everything in Free for your personal workspace',
      'GitHub, Linear, and Notion personal integrations',
      'Connected coding and planning assistants with undoable change sets',
      'Athena briefings, recommendations, and voice workflows',
    ],
    ctaLabel: 'Start 14-day trial',
    homeCtaLabel: 'Compare all features',
    ctaHref: 'billing',
    homeCtaHref: 'pricing',
    homeCtaStyle: 'text-link',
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
      'Organization-wide integrations and agent session controls',
    ],
    ctaLabel: 'Contact us',
    homeCtaLabel: 'Contact us',
    ctaHref: 'teams-mail',
    homeCtaHref: 'teams-mail',
    homeCtaStyle: 'button',
  },
];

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
    capability: 'MCP server and OAuth 2.1 API',
    detail:
      'Connect Claude Code, Codex, and custom scripts over Streamable HTTP MCP with scoped consent and undoable change sets.',
    free: '—',
    pro: 'Personal workspace',
    teams: 'Shared organizations',
  },
  {
    capability: 'Athena and voice features',
    detail:
      'Morning briefings, priority calls, approval-gated follow-ups, and voice workflows grounded in your plan.',
    free: '—',
    pro: 'Included',
    teams: 'Included',
  },
  {
    capability: 'Workspaces, teams, and permissions',
    detail:
      'Multiple shared workspaces, role-based access control, and review gates for collaborators and agents.',
    free: '1 personal workspace',
    pro: '1 personal workspace',
    teams: 'Unlimited shared workspaces',
  },
  {
    capability: 'Workspace data export',
    detail:
      'Download your full workspace records and manifest anytime from Data and privacy settings.',
    free: 'Included',
    pro: 'Included',
    teams: 'Included',
  },
];

export const BILLING_FAQ: readonly FaqItem[] = [
  {
    question: 'How is Docket for Teams priced?',
    answer:
      'Docket for Teams starts at $29 a month for organizations up to 10 people and scales in flat organization-size bands as your team grows. Email support@clearthedocket.com with your team size and workspace needs to set up a plan.',
  },
  {
    question: 'How does the 14-day Docket Pro trial work?',
    answer:
      'Try Docket Pro free for 14 days at Checkout. Cancel before the trial ends to avoid being charged.',
  },
  {
    question: 'What happens to workspace data if I cancel?',
    answer:
      'Personal workspaces return to free Docket and remain writable. Shared workspaces switch to read-only so your team can view and export records anytime.',
  },
  {
    question: 'How do student and nonprofit discounts work?',
    answer:
      'Apply in Billing settings with a school email or enrollment document for 50% off Docket Pro ($4/month), or an EIN or IRS determination letter for 50% off Docket for Teams. Approved discounts run for 12 months.',
  },
];
