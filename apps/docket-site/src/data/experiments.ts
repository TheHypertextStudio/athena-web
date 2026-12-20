import type { HeadlineExperiment } from '@docket/marketing-sites/experiments';

/** Active homepage headline A/B test and `utm_campaign` tailoring served at the Cloudflare edge. */
export const HERO_TITLE_EXPERIMENT: HeadlineExperiment = {
  id: 'hero-title',
  cookieName: 'docket_exp_hero',
  queryParam: 'utm_content',
  campaignParam: 'utm_campaign',
  targetId: 'hero-title',
  defaultVariantId: 'every-kind',
  variants: [
    {
      id: 'every-kind',
      lines: ['One platform for', 'every kind of work.'],
      title: 'Docket — One platform for every kind of work',
    },
    {
      id: 'harness',
      lines: ['A harness for', 'your entire company.'],
      title: 'Docket — A harness for your entire company',
    },
    {
      id: 'all-work',
      lines: ['The platform for', 'all your work.'],
      title: 'Docket — The platform for all your work',
    },
    {
      id: 'operating-system',
      lines: ['Your operating system', 'for ambitious work.'],
      title: 'Docket — Your operating system for ambitious work',
    },
    {
      id: 'whole-company',
      lines: ['Plan your whole company,', 'down to the day.'],
      title: 'Docket — Plan your whole company, down to the day',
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
      lines: ['Your life operating', 'system, built in.'],
      lead: 'Replace brittle Notion templates and separate timers with daily schedules tied to your projects and calendar.',
      secondaryCtaLabel: 'Docket for individuals',
      secondaryCtaHref: '/for/individuals/',
      title: 'Docket for Individuals — Your life operating system, built in',
      description:
        'Replace brittle templates and separate timers with daily schedules tied to your projects and calendar.',
    },
    {
      id: 'teams',
      lines: ['One workspace for', 'your whole team.'],
      lead: 'Bring engineering, design, marketing, and ops together on flat organization pricing from $29 a month.',
      secondaryCtaLabel: 'Docket for teams',
      secondaryCtaHref: '/for/teams/',
      title: 'Docket for Teams — One workspace for your whole team',
      description:
        'Bring engineering, design, marketing, and ops together on flat organization pricing from $29 a month.',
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
      lines: ['Connect strategy', 'to daily execution.'],
      lead: 'Tie quarterly initiatives, recurring workflows, and team schedule capacity together without heavy suite overhead.',
      secondaryCtaLabel: 'Docket for operations',
      secondaryCtaHref: '/for/operations/',
      title: 'Docket for Operations — Connect strategy to daily execution',
      description:
        'Tie quarterly initiatives, recurring workflows, and team schedule capacity together without heavy suite overhead.',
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
