/**
 * The Northline workspace that release captures show: its people, vocabulary, briefs, Jordan's
 * day, and Athena's work in progress.
 *
 * @remarks
 * Every date is relative to the capture day, Tuesday 2026-01-06, never to the server's clock.
 * The content reads as a small product team's real work, so titles stay plain and specific.
 * {@link file://../collateral-seed.ts} writes it through the API.
 */
import type { Health } from '@docket/work/capability-contract';
import type { Priority } from '@docket/work/task-contract';

export const WORKSPACE_NAME = 'Northline';
export const ACCOUNT_NAME = 'Jordan Ellis';
export const OUTCOME_TITLE = 'Ready for paid teams';
export const OUTCOME_SUMMARY =
  'Launch paid plans, prepare customer onboarding, and make billing ready for teams.';
export const HUB_DATE = '2026-01-06';
export const HUB_TIMEZONE = 'America/Los_Angeles';
/** America/Los_Angeles is UTC-8 for the whole capture window, so local times map without DST. */
export const UTC_OFFSET_HOURS = 8;

export type PersonKey = 'jordan' | 'robin' | 'sam' | 'alex' | 'priya' | 'mateo' | 'lena';
export type TaskState = 'backlog' | 'todo' | 'in_progress' | 'done';
export type { Health, Priority };
/** `[ref, title, assignee, state, priority, dueDate]`, one task per line. */
export type TaskSeed = readonly [string, string, PersonKey, TaskState, Priority, string];
/** A preset entity-display color key; see `ENTITY_DISPLAY_COLOR_KEYS`. */
export type DisplayColor =
  'primary' | 'blue' | 'sky' | 'teal' | 'green' | 'amber' | 'orange' | 'rose' | 'purple' | 'indigo';
/** A Material Symbols name and a display color, as the icon picker saves them. */
export type Glyph = readonly [string, DisplayColor];

export interface ProjectSeed {
  readonly ref: string;
  readonly title: string;
  readonly summary: string;
  readonly lead: PersonKey;
  readonly program: ProgramKey;
  readonly status: 'planned' | 'active';
  /** `null` leaves the health unset, which the portfolio draws as a neutral bar. */
  readonly health: Health | null;
  readonly priority: Priority;
  readonly startDate: string;
  readonly targetDate: string;
  readonly glyph: Glyph;
  readonly labels: readonly LabelKey[];
  /** `[name, targetDate]`, drawn as markers on the portfolio bar. */
  readonly milestones: readonly (readonly [string, string])[];
  readonly tasks: readonly TaskSeed[];
}

/** The colleagues beside the signed-in person; `jordan` is the account itself. */
export const PEOPLE: readonly (readonly [Exclude<PersonKey, 'jordan'>, string, string])[] = [
  ['robin', 'Robin Okafor', 'Head of product'],
  ['sam', 'Sam Rivera', 'Staff engineer'],
  ['alex', 'Alex Chen', 'Solutions engineer'],
  ['priya', 'Priya Nair', 'Product designer'],
  ['mateo', 'Mateo Silva', 'Customer support lead'],
  ['lena', 'Lena Hoffmann', 'Backend engineer'],
];

export type LabelKey =
  | 'exports'
  | 'billing'
  | 'design'
  | 'customer'
  | 'infrastructure'
  | 'docs'
  | 'mobile'
  | 'bug'
  | 'launch'
  | 'security';

/** Workspace labels with their palette colors (`LABEL_COLOR_KEYS`), one hue each. */
export const LABELS: readonly (readonly [LabelKey, string, string])[] = [
  ['exports', 'Exports', 'teal'],
  ['billing', 'Billing', 'amber'],
  ['design', 'Design', 'pink'],
  ['customer', 'Customer request', 'coral'],
  ['infrastructure', 'Infrastructure', 'indigo'],
  ['docs', 'Docs', 'green'],
  ['mobile', 'Mobile', 'violet'],
  ['bug', 'Bug', 'plum'],
  ['launch', 'Launch', 'blue'],
  ['security', 'Security', 'slate'],
];

export type ProgramKey = 'monetization' | 'platform' | 'experience';

/** Programs group the portfolio's rows; each row names its program beside the project. */
export const PROGRAMS: readonly (readonly [ProgramKey, string, string, PersonKey, Glyph])[] = [
  [
    'monetization',
    'Monetization',
    'Turn trials into paying teams and keep billing simple.',
    'robin',
    ['payments', 'amber'],
  ],
  [
    'platform',
    'Platform',
    'Keep Northline fast and trustworthy as workspaces grow.',
    'sam',
    ['dns', 'indigo'],
  ],
  [
    'experience',
    'Customer experience',
    'Help every new team get set up without waiting on us.',
    'mateo',
    ['support_agent', 'green'],
  ],
];

/** Extra substance for individual tasks, keyed by task ref. */
export interface TaskDetail {
  readonly summary?: string;
  readonly description?: string;
  readonly labels?: readonly LabelKey[];
  readonly glyph?: Glyph;
  /** Subtasks as `[ref, title, assignee, state]`, sharing the parent's project and due date. */
  readonly subtasks?: readonly (readonly [string, string, PersonKey, TaskState])[];
  /** Comments the signed-in person left, oldest first. */
  readonly comments?: readonly string[];
}

export const CSV_EXPORT_DESCRIPTION = `## Outcome

Teams on Northline Pro can export every project, task, and comment in their workspace to CSV, so finance and operations can report on work without asking us for a spreadsheet. Paid teams ask for the export first during trials, and the Pro launch on January 23 waits on it.

## Approach

Stream rows from the reporting replica in pages of 5,000 and write them straight to object storage. The person who started the export gets an email with a download link that expires after 24 hours.

## Acceptance criteria

- [x] Columns match the import template, in the same order
- [x] Exports respect workspace permissions, so private projects stay out of a member's file
- [x] The download link expires after 24 hours
- [ ] Large workspaces export in under 30 seconds
- [ ] Failed exports retry once and then tell the person what went wrong
- [ ] Release review signed off by Robin
`;

export const ANNOUNCEMENT_DESCRIPTION = `## Outcome

Existing customers and trial teams learn what Northline Pro adds and what it costs on the morning it ships, from one post and one email that agree with the pricing page.

## Approach

Robin drafts the post from the launch brief. Priya takes the screenshots from the production build once exports and admin controls are live. Mateo's team gets the FAQ a week ahead, so support answers match the post.

## Acceptance criteria

- [ ] The post covers exports, admin controls, and per-seat pricing in under 600 words
- [ ] Every screenshot comes from the production build
- [ ] Prices match the pricing page exactly
- [ ] Support has the pricing FAQ by January 16
- [ ] The email reaches trial teams on the morning of January 23
- [ ] Robin and Priya both approve the final draft
`;

export const TASK_DETAILS: Readonly<Record<string, TaskDetail>> = {
  'csv-export': {
    summary: 'Let paid teams export every project, task, and comment to CSV.',
    description: CSV_EXPORT_DESCRIPTION,
    labels: ['exports', 'launch'],
    glyph: ['table_view', 'teal'],
    subtasks: [
      ['csv-stream', 'Stream rows from the reporting replica', 'sam', 'done'],
      ['csv-storage', 'Write export files to object storage', 'sam', 'done'],
      ['csv-email', 'Email the download link', 'sam', 'in_progress'],
      ['csv-retry', 'Retry a failed export once', 'sam', 'todo'],
    ],
    comments: [
      'The Halden pilot copy on staging has 118,000 tasks and 400,000 comments, so it is the right size for the 30 second check.',
      'Robin wants the release review on Thursday. We can merge once the retry path is in.',
    ],
  },
  announcement: {
    summary: 'Tell customers and trial teams what Pro adds and what it costs.',
    description: ANNOUNCEMENT_DESCRIPTION,
    labels: ['launch', 'docs'],
    glyph: ['campaign', 'blue'],
    comments: [
      'The draft goes to Robin and Priya on January 14, which leaves a week for screenshots from the production build.',
    ],
  },
  permissions: { labels: ['security'] },
  'price-copy': { labels: ['design'] },
  'pricing-page': { labels: ['design', 'launch'] },
  'feature-flags': { labels: ['infrastructure'] },
  'csv-review': { labels: ['exports'] },
  'pricing-faq': { labels: ['docs', 'billing'] },
  'release-notes': { labels: ['docs'] },
  'team-subs': {
    labels: ['billing'],
    comments: [
      'The renewal and seat-change scenarios are in the billing runbook. Stripe test clocks get through all six in about ten minutes.',
    ],
  },
  invoices: { labels: ['billing'] },
  proration: { labels: ['billing'] },
  'card-retries': { labels: ['billing'] },
  'tax-ids': { labels: ['billing', 'customer'] },
  'proration-sync': { labels: ['billing'] },
  'setup-guide': { labels: ['docs'] },
  'pilot-setup': { labels: ['customer'] },
  'pilot-call': { labels: ['customer'] },
  'sso-checklist': { labels: ['security'] },
  'pilot-reply': { labels: ['customer'] },
  'billing-articles': { labels: ['docs', 'billing'] },
  'setup-screens': { labels: ['docs'] },
  'search-terms': { labels: ['docs'] },
  'offline-article': { labels: ['docs', 'mobile'] },
  'offline-cache': { labels: ['mobile'] },
  'offline-merge': { labels: ['mobile', 'bug'] },
  'offline-status': { labels: ['mobile', 'design'] },
  'offline-tests': { labels: ['mobile'] },
  'replica-lag': { labels: ['infrastructure'] },
  'replica-cutover': { labels: ['infrastructure'] },
  'export-bugs': { labels: ['bug', 'exports'] },
  'audit-events': { labels: ['security'] },
  'audit-export': { labels: ['security', 'exports'] },
  'audit-retention': { labels: ['security'] },
  'limits-proposal': { labels: ['infrastructure'] },
  'insights-interviews': { labels: ['design', 'customer'] },
  'checklist-steps': { labels: ['design'] },
  'checklist-copy': { labels: ['docs', 'design'] },
};

/** Comments on whole projects, keyed by project ref. */
export const PROJECT_COMMENTS: Readonly<Record<string, string>> = {
  'audit-log':
    'The replica cutover took most of a week from this project. I moved the admin view to January 21 and marked the project off track until the event schema lands.',
  'team-billing':
    'Proration is the risk here. Sam is pairing with Alex on seat changes this week, and we will know by Friday whether February 6 holds.',
};

/**
 * Jordan's accepted day as local `HH:MM` blocks. The first block spans the 09:41 capture clock, so
 * Today shows work under way rather than a day that has not started.
 */
export const DAY_BLOCKS: readonly (readonly [string, string, string])[] = [
  ['csv-review', '09:00', '10:15'],
  ['pricing-faq', '10:30', '11:15'],
  ['release-notes', '11:15', '12:00'],
  ['pilot-reply', '13:00', '13:30'],
  ['proration-sync', '13:30', '14:00'],
  ['checklist-copy', '14:00', '14:45'],
  ['export-bugs', '15:00', '15:45'],
  ['offline-article', '16:00', '16:30'],
];
export const DAY_START = '09:00';
export const DAY_FINISH = '17:30';
/** The seeded history appears to span four weeks, ending just before Jordan's first block. */
export const HISTORY_START = '2025-12-08T09:00:00-08:00';
export const HISTORY_END = '08:55';

/**
 * Athena part way through work Jordan handed it from the CSV export brief at 09:18, as local
 * `HH:MM` notes. The last note is what the task page shows Athena doing at 09:41.
 */
export const ATHENA_WORK = {
  task: 'csv-export',
  prompt: 'Get large CSV exports under 30 seconds',
  startedAt: '09:18',
  steps: [
    [
      '09:19',
      'Exporting the Halden pilot copy on staging, with 118,400 tasks and 402,000 comments. The first run took 52 seconds.',
    ],
    [
      '09:27',
      'Most of that time goes to the comment query, which runs once per task. Loading the comments for each page of 5,000 tasks at once brings the same export to 24 seconds.',
    ],
    [
      '09:36',
      'Running the export three more times to confirm the timing, then I will write up the change on the task for Sam.',
    ],
  ],
} as const;

/** One selectable answer offered by an Athena question request. */
export interface AthenaRequestOption {
  readonly value: string;
  readonly label: string;
}

/** One change Athena proposes, or one question it asks, on a task from {@link PLAN_PROJECTS}. */
export type AthenaRequest = {
  readonly task: string;
  readonly prompt: string;
  readonly startedAt: string;
  readonly at: string;
} & (
  | {
      readonly kind: 'approval';
      readonly tool: string;
      readonly summary: string;
      /** The tool's input; the seed adds the workspace and task to a Docket change. */
      readonly input: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: 'question';
      readonly question: string;
      readonly actionSummary: string;
      readonly options: readonly AthenaRequestOption[];
    }
);

/** What Athena waits on Jordan for at 9:41, the same three requests Docket for Android shows. */
export const ATHENA_REQUESTS: readonly AthenaRequest[] = [
  {
    kind: 'approval',
    task: 'pilot-reply',
    prompt: 'Draft a reply to Halden about exports and the kickoff',
    startedAt: '09:05',
    at: '09:12',
    tool: 'send_email',
    summary: 'Email Halden about exports and the kickoff',
    input: {
      to: 'Ingrid Moen, Halden',
      subject: 'CSV export and your kickoff',
      body: 'Hi Ingrid,\n\nCSV export is in review now and ships with Northline Pro on January 23. We are testing it on a copy of your pilot workspace.\n\nAlex will send the kickoff agenda this week.\n\nJordan',
    },
  },
  {
    kind: 'question',
    task: 'offline-article',
    prompt: 'Update the offline sync article for the beta',
    startedAt: '08:40',
    at: '08:47',
    question: 'When should the offline sync article go live?',
    actionSummary: 'Publishes the updated article',
    options: [
      { value: 'beta', label: 'With the beta on January 28' },
      { value: 'now', label: 'As soon as I approve it' },
    ],
  },
  {
    kind: 'approval',
    task: 'release-notes',
    prompt: 'Start the release notes',
    startedAt: '08:24',
    at: '08:31',
    tool: 'update',
    summary: 'Start the release notes with CSV export',
    input: {
      description:
        'Export every project, task, and comment in your workspace to CSV. We email you a download link that works for 24 hours.',
    },
  },
];
