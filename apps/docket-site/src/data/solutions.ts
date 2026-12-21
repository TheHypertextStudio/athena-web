/** Metadata for a Docket solution landing page organized by team scale or workflow. */
export interface SolutionEntry {
  slug: string;
  title: string;
  axis: 'scale' | 'workflow';
  icon: 'user' | 'student' | 'users' | 'nonprofit' | 'code' | 'campaign' | 'settings';
  summary: string;
}

/** Catalog of Docket solution pages featured across the marketing site. */
export const SOLUTIONS: readonly SolutionEntry[] = [
  {
    slug: 'individuals',
    title: 'Individuals',
    axis: 'scale',
    icon: 'user',
    summary:
      'Replace brittle Notion life-OS templates and separate timers with daily schedules tied to your projects and calendar.',
  },
  {
    slug: 'students',
    title: 'Students',
    axis: 'scale',
    icon: 'student',
    summary:
      'Balance courses, research, and side projects on one rolling calendar grid, with 50% off Docket Pro after verification.',
  },
  {
    slug: 'teams',
    title: 'Small teams',
    axis: 'scale',
    icon: 'users',
    summary:
      'Bring engineering, design, marketing, and contractors into one workspace on flat organization bands starting at $29/month.',
  },
  {
    slug: 'nonprofits',
    title: 'Nonprofits',
    axis: 'scale',
    icon: 'nonprofit',
    summary:
      'Run grants, programs, and seasonal volunteer cycles without per-seat penalties, at 50% off Docket for Teams.',
  },
  {
    slug: 'engineering',
    title: 'Engineering',
    axis: 'workflow',
    icon: 'code',
    summary:
      'Connect releases, dependencies, and connected coding assistants alongside the non-technical teams shipping with you.',
  },
  {
    slug: 'marketing',
    title: 'Marketing',
    axis: 'workflow',
    icon: 'campaign',
    summary:
      'Configure campaign terminology, reusable launch checklists, and shared dates linked directly to product milestones.',
  },
  {
    slug: 'operations',
    title: 'Operations',
    axis: 'workflow',
    icon: 'settings',
    summary:
      'Tie quarterly initiatives, recurring templates, and people schedule capacity together without heavy suite overhead.',
  },
];
