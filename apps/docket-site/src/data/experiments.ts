import { PLAN_CATALOG } from '@docket/billing/catalog';
import type { HeadlineExperiment } from '@docket/marketing-sites/experiments';

const TEAMS_BASE_PRICE = PLAN_CATALOG.docket_teams.priceDisplay.replace(/^From\s+/i, '');

/** Active homepage headline A/B test and `utm_campaign` tailoring served at the Cloudflare edge. */
export const HERO_TITLE_EXPERIMENT: HeadlineExperiment = {
  id: 'hero-title',
  cookieName: 'docket_exp_hero',
  queryParam: 'utm_content',
  campaignParam: 'utm_campaign',
  targetId: 'hero-title',
  defaultVariantId: 'daily-schedules',
  variants: [
    {
      id: 'daily-schedules',
      lines: ['Plan projects and daily', 'schedules in one workspace.'],
      title: 'Docket — Plan projects and daily schedules in one workspace',
    },
    {
      id: 'whole-company',
      lines: ['Plan your whole company,', 'down to the day.'],
      title: 'Docket — Plan your whole company, down to the day',
    },
    {
      id: 'shared-execution',
      lines: ['One workspace for plans,', 'calendars, and execution.'],
      title: 'Docket — One workspace for plans, calendars, and execution',
    },
  ],
  campaigns: [
    {
      id: 'students',
      lines: ['Plan your term,', 'down to today.'],
      lead: 'Balance classes, research, and side projects on one calendar grid, with 50% off Docket Pro for students.',
      secondaryCtaLabel: 'Docket for students',
      secondaryCtaHref: '/for/students/',
      title: 'Docket for Students — Plan your term, down to today',
      description:
        'Balance classes, research, and side projects on one calendar grid, with 50% off Docket Pro for students.',
    },
    {
      id: 'individuals',
      lines: ['Projects and daily', 'schedules, connected.'],
      lead: 'Skip custom Notion database upkeep and separate timers with daily schedules tied to your projects and calendar.',
      secondaryCtaLabel: 'Docket for individuals',
      secondaryCtaHref: '/for/individuals/',
      title: 'Docket for Individuals — Projects and daily schedules, connected',
      description:
        'Replace brittle templates and separate timers with daily schedules tied to your projects and calendar.',
    },
    {
      id: 'teams',
      lines: ['One workspace for', 'your whole team.'],
      lead: `Bring engineering, design, marketing, and ops together on flat organization pricing from ${TEAMS_BASE_PRICE} a month.`,
      secondaryCtaLabel: 'Docket for teams',
      secondaryCtaHref: '/for/teams/',
      title: 'Docket for Teams — One workspace for your whole team',
      description: `Bring engineering, design, marketing, and ops together on flat organization pricing from ${TEAMS_BASE_PRICE} a month.`,
    },
    {
      id: 'engineering',
      lines: ['Ship engineering', 'with every team.'],
      lead: 'Connect releases, dependencies, and coding assistants alongside marketing, design, and operations.',
      secondaryCtaLabel: 'Docket for engineering',
      secondaryCtaHref: '/for/engineering/',
      title: 'Docket for Engineering — Ship engineering with every team',
      description:
        'Connect releases, dependencies, and coding assistants alongside marketing, design, and operations.',
    },
    {
      id: 'marketing',
      lines: ['Run launches on', 'the product plan.'],
      lead: 'Use campaign terminology, launch checklists, and shared timelines connected directly to product milestones.',
      secondaryCtaLabel: 'Docket for marketing',
      secondaryCtaHref: '/for/marketing/',
      title: 'Docket for Marketing — Run launches on the product plan',
      description:
        'Use campaign terminology, launch checklists, and shared timelines connected directly to product milestones.',
    },
    {
      id: 'operations',
      lines: ['Tie quarterly plans', 'to daily schedules.'],
      lead: 'Connect ongoing programs, reusable templates, and team calendar capacity without heavy suite overhead.',
      secondaryCtaLabel: 'Docket for operations',
      secondaryCtaHref: '/for/operations/',
      title: 'Docket for Operations — Tie quarterly plans to daily schedules',
      description:
        'Connect ongoing programs, reusable templates, and team calendar capacity without heavy suite overhead.',
    },
    {
      id: 'nonprofits',
      lines: ['Coordinate missions', 'without seat fees.'],
      lead: 'Run grants, programs, and volunteer cycles in one shared workspace at 50% off Docket for Teams.',
      secondaryCtaLabel: 'Docket for nonprofits',
      secondaryCtaHref: '/for/nonprofits/',
      title: 'Docket for Nonprofits — Coordinate missions without seat fees',
      description:
        'Run grants, programs, and volunteer cycles in one shared workspace at 50% off Docket for Teams.',
    },
  ],
};
