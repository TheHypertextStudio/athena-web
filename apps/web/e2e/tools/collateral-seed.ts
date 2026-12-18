/**
 * `pnpm --filter @docket/web exec tsx e2e/tools/collateral-seed.ts --session=<storageState.json>` —
 * fill a fresh throwaway account with the fictional Northline workspace that marketing captures
 * show.
 *
 * @remarks
 * Captures render the real app with the browser clock fixed at 2026-01-06 09:41 in
 * America/Los_Angeles, a Tuesday. Every date below is therefore written relative to that day and
 * not to the server's clock, so due dates, project windows, and the daily plan read as current in
 * the capture. The server stamps creation and update times, activity, and plan confirmations with
 * the real time of the seed, and nothing in the public API can move them. The last step therefore
 * calls the local-only `/internal/demo/orgs/:orgId/backdate` route, which maps every stamp written
 * since the workspace was created onto the four weeks before the capture morning, in their original
 * order. The API registers that route only when `APP_MODE` is `local` or `test`.
 *
 * The script writes only through the authenticated HTTP API, as
 * `docs/engineering/ui-verification.md` ("Seeding data") describes: the session cookie from the
 * Playwright storage state that {@link file://./dev-session.ts} wrote, and the web origin as the
 * `origin` header. The outcome plan is built and confirmed through the planning canvas's own API
 * (`/v1/me/plans`), so the plan page shows confirmed nodes rather than a canvas assembled behind
 * its back. Colleagues are accountless workspace people, which the roster, assignee pickers, and
 * lead fields treat exactly like members with an account.
 *
 * It runs once per fresh account and refuses to run when the account already belongs to a
 * workspace named Northline. It also refuses any non-local origin, because it activates the paid
 * plan through the local billing webhook and rewrites history through the local demo route.
 *
 * Usage (from `apps/web`, with the dev stack's environment):
 *   APP_URL=... API_URL=... tsx e2e/tools/collateral-seed.ts --session=playwright/.auth/x.json
 *
 * Prints the ids the captures need as one JSON object and writes the same object to
 * `<session>.collateral.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertLocalAuditOrigins } from '../helpers/mobile-audit-fixture';

const WORKSPACE_NAME = 'Northline';
const ACCOUNT_NAME = 'Jordan Ellis';
const OUTCOME_TITLE = 'Ready for paid teams';
const OUTCOME_SUMMARY =
  'Launch paid plans, prepare customer onboarding, and make billing ready for teams.';
const HUB_DATE = '2026-01-06';
const HUB_TIMEZONE = 'America/Los_Angeles';
/** America/Los_Angeles is UTC-8 for the whole capture window, so local times map without DST. */
const UTC_OFFSET_HOURS = 8;

type PersonKey = 'jordan' | 'robin' | 'sam' | 'alex' | 'priya' | 'mateo';
type TaskState = 'backlog' | 'todo' | 'in_progress' | 'done';
type Priority = 'urgent' | 'high' | 'medium' | 'low' | 'none';
/** `[ref, title, assignee, state, priority, dueDate]`, one task per line. */
type TaskSeed = readonly [string, string, PersonKey, TaskState, Priority, string];

interface ProjectSeed {
  readonly ref: string;
  readonly title: string;
  readonly summary: string;
  readonly lead: PersonKey;
  readonly status: 'planned' | 'active';
  readonly health: 'on_track' | 'at_risk' | 'off_track';
  readonly priority: Priority;
  readonly startDate: string;
  readonly targetDate: string;
  readonly tasks: readonly TaskSeed[];
}

/** The colleagues beside the signed-in person; `jordan` is the account itself. */
const PEOPLE: readonly (readonly [Exclude<PersonKey, 'jordan'>, string, string])[] = [
  ['robin', 'Robin Okafor', 'Head of product'],
  ['sam', 'Sam Rivera', 'Staff engineer'],
  ['alex', 'Alex Chen', 'Solutions engineer'],
  ['priya', 'Priya Nair', 'Product designer'],
  ['mateo', 'Mateo Silva', 'Customer support lead'],
];

const CSV_EXPORT_SUMMARY = 'Let paid teams export every project, task, and comment to CSV.';
const CSV_EXPORT_DESCRIPTION = `## Outcome

Teams on Northline Pro can export every project, task, and comment in their workspace to CSV, so finance and operations can report on work without asking us for a spreadsheet. Paid teams ask for the export first during trials, and the Pro launch on January 23 waits on it.

## Approach

Stream rows from the reporting replica in pages of 5,000 and write them straight to object storage. The person who started the export gets an email with a download link that expires after 24 hours.

## Acceptance criteria

- [x] Columns match the import template, in the same order
- [x] Exports respect workspace permissions, so private projects stay out of a member's file
- [ ] Large workspaces export in under 30 seconds
- [ ] Failed exports retry once and then tell the person what went wrong
- [ ] Release review signed off by Robin
`;

/** Projects connected to the outcome plan, in canvas order. */
const PLAN_PROJECTS: readonly ProjectSeed[] = [
  {
    ref: 'pro-launch',
    title: 'Northline Pro launch',
    summary: 'Ship the Pro tier with exports, admin controls, and a pricing page teams can trust.',
    lead: 'robin',
    status: 'active',
    health: 'on_track',
    priority: 'high',
    startDate: '2025-12-15',
    targetDate: '2026-01-23',
    tasks: [
      ['csv-export', 'Build CSV export', 'sam', 'in_progress', 'high', '2026-01-09'],
      ['permissions', 'Verify workspace permissions', 'alex', 'in_progress', 'high', '2026-01-12'],
      ['announcement', 'Write the launch announcement', 'robin', 'todo', 'medium', '2026-01-16'],
      ['price-copy', 'Price page copy review', 'priya', 'done', 'medium', '2026-01-05'],
      [
        'feature-flags',
        'Turn on Pro features per workspace',
        'sam',
        'done',
        'medium',
        '2025-12-19',
      ],
      [
        'csv-review',
        'Review the CSV export pull request',
        'jordan',
        'in_progress',
        'high',
        HUB_DATE,
      ],
      ['pricing-faq', 'Prepare pricing FAQ', 'jordan', 'todo', 'medium', HUB_DATE],
      ['release-notes', 'Write the release notes draft', 'jordan', 'todo', 'medium', '2026-01-08'],
    ],
  },
  {
    ref: 'team-billing',
    title: 'Team billing',
    summary: 'Bill teams per seat with clean invoices, fair proration, and gentle card retries.',
    lead: 'sam',
    status: 'active',
    health: 'at_risk',
    priority: 'high',
    startDate: '2026-01-05',
    targetDate: '2026-02-06',
    tasks: [
      ['team-subs', 'Test team subscriptions', 'sam', 'in_progress', 'high', '2026-01-14'],
      ['invoices', 'Review invoices', 'robin', 'todo', 'medium', '2026-01-20'],
      ['proration', 'Prorate seat changes', 'sam', 'todo', 'high', '2026-01-23'],
      ['card-retries', 'Handle failed card retries', 'alex', 'backlog', 'medium', '2026-01-30'],
      ['proration-sync', 'Sync with Sam on proration', 'jordan', 'todo', 'medium', '2026-01-07'],
    ],
  },
  {
    ref: 'enterprise-onboarding',
    title: 'Enterprise onboarding',
    summary: 'Give larger teams a guided setup, from the pilot call to single sign-on.',
    lead: 'alex',
    status: 'planned',
    health: 'on_track',
    priority: 'medium',
    startDate: '2026-01-19',
    targetDate: '2026-02-27',
    tasks: [
      ['setup-guide', 'Publish the setup guide', 'alex', 'todo', 'medium', '2026-02-06'],
      ['pilot-setup', 'Walk through the pilot setup', 'alex', 'backlog', 'high', '2026-02-13'],
      ['sso-checklist', 'Draft the SSO checklist', 'sam', 'todo', 'low', '2026-01-28'],
      ['pilot-reply', 'Reply to the pilot customer', 'jordan', 'todo', 'high', '2026-01-07'],
    ],
  },
];

/** Projects outside the outcome plan, so the portfolio timeline carries five lanes. */
const OTHER_PROJECTS: readonly ProjectSeed[] = [
  {
    ref: 'mobile-offline',
    title: 'Mobile offline mode',
    summary: 'Keep the task list usable on the train and sync it cleanly on reconnect.',
    lead: 'priya',
    status: 'active',
    health: 'at_risk',
    priority: 'medium',
    startDate: '2025-12-15',
    targetDate: '2026-02-20',
    tasks: [
      [
        'offline-cache',
        'Cache the task list on device',
        'sam',
        'in_progress',
        'medium',
        '2026-01-15',
      ],
      [
        'offline-merge',
        'Resolve edit conflicts after reconnect',
        'priya',
        'todo',
        'high',
        '2026-01-30',
      ],
      ['offline-status', 'Show sync status in the header', 'priya', 'done', 'low', '2025-12-23'],
    ],
  },
  {
    ref: 'help-center',
    title: 'Help center refresh',
    summary: 'Rewrite the articles paid teams read first, with current screenshots.',
    lead: 'mateo',
    status: 'planned',
    health: 'on_track',
    priority: 'low',
    startDate: '2026-01-12',
    targetDate: '2026-02-13',
    tasks: [
      ['billing-articles', 'Rewrite the billing articles', 'mateo', 'todo', 'medium', '2026-01-27'],
      ['setup-screens', 'Add screenshots for team setup', 'mateo', 'backlog', 'low', '2026-02-10'],
      [
        'offline-article',
        'Update the offline sync help article',
        'jordan',
        'todo',
        'low',
        '2026-01-09',
      ],
    ],
  },
];

/**
 * Jordan's accepted day as local `HH:MM` blocks. The first block spans the 09:41 capture clock, so
 * Today shows work under way rather than a day that has not started.
 */
const DAY_BLOCKS: readonly (readonly [string, string, string])[] = [
  ['csv-review', '09:00', '10:15'],
  ['pricing-faq', '10:30', '12:00'],
  ['pilot-reply', '13:00', '13:30'],
  ['proration-sync', '13:30', '14:00'],
  ['offline-article', '14:30', '15:15'],
];
const DAY_START = '09:00';
const DAY_FINISH = '17:30';
/** The seeded history appears to span four weeks, ending just before Jordan's first block. */
const HISTORY_START = '2025-12-08T09:00:00-08:00';
const HISTORY_END = '08:55';

interface OrgCreated {
  readonly organization: { readonly id: string };
  readonly defaultTeam: { readonly id: string };
  readonly ownerActorId: string;
}

interface PlanOut {
  readonly id: string;
  readonly revision: number;
  readonly document: { readonly nodes: readonly { readonly ref: string }[] };
}

type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/** What every seeding step shares once the workspace exists. */
interface Seeding {
  readonly api: Api;
  readonly orgId: string;
  readonly teamId: string;
  readonly actors: Readonly<Record<PersonKey, string>>;
  /** Created record ids by seed ref. */
  readonly ids: Map<string, string>;
}

function log(message: string): void {
  console.error(`[collateral-seed] ${message}`);
}

/** The UTC instant of a local `HH:MM` on the capture day. */
function localInstant(time: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 0, 6, hours + UTC_OFFSET_HOURS, minutes)).toISOString();
}

function minutesBetween(start: string, end: string): number {
  return (Date.parse(localInstant(end)) - Date.parse(localInstant(start))) / 60_000;
}

function idOf(ids: ReadonlyMap<string, string>, ref: string): string {
  const id = ids.get(ref);
  if (!id) throw new Error(`No record was created for ${ref}.`);
  return id;
}

/** Authenticated JSON calls under one API prefix, carrying the browser session. */
function apiClient(apiOrigin: string, webOrigin: string, cookie: string, prefix = '/v1'): Api {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${apiOrigin}${prefix}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        cookie,
        origin: webOrigin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} returned ${String(response.status)}: ${text}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  };
}

/**
 * Give the workspace the paid plan a production checkout would, so captures show Pro surfaces
 * rather than upgrade prompts. This is the same local billing webhook seed the mobile audit
 * fixture uses.
 */
async function activateDocketPro(api: Api, apiOrigin: string, orgId: string): Promise<void> {
  const customerId = `northline-customer-${orgId}`;
  const createdAt = new Date().toISOString();
  const subscription = {
    id: `northline-subscription-${orgId}`,
    customerId,
    referenceId: orgId,
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  };
  const events = [
    { type: 'checkout.completed', referenceId: orgId, customerId, createdAt },
    { type: 'subscription.updated', referenceId: orgId, customerId, createdAt, subscription },
  ];
  for (const event of events) {
    const response = await fetch(`${apiOrigin}/internal/billing/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: `${event.type}-${orgId}-${crypto.randomUUID()}`, ...event }),
    });
    if (!response.ok) {
      throw new Error(
        `Billing webhook returned ${String(response.status)}: ${await response.text()}`,
      );
    }
  }
  const billing = await api<{ products: { productKey: string; status: string }[] }>(
    'GET',
    `/orgs/${orgId}/billing`,
  );
  if (billing.products.find((p) => p.productKey === 'docket_pro')?.status !== 'active') {
    throw new Error('The local billing webhook did not activate Docket Pro for Northline.');
  }
}

/** Rename the account, pin the Hub's timezone, and create the paid workspace with its people. */
async function createWorkspace(api: Api, apiOrigin: string): Promise<Seeding> {
  const orgs = await api<{ items: { name: string }[] }>('GET', '/orgs');
  if (orgs.items.some((org) => org.name === WORKSPACE_NAME)) {
    throw new Error(
      `This account already has a ${WORKSPACE_NAME} workspace. Create a fresh session with dev-session.ts.`,
    );
  }
  log(`renaming the account to ${ACCOUNT_NAME} and setting the Hub to ${HUB_TIMEZONE}`);
  await api('PATCH', '/me/account/profile', { name: ACCOUNT_NAME });
  await api('PATCH', '/hub/preferences', { timezone: HUB_TIMEZONE });

  log(`creating the ${WORKSPACE_NAME} workspace and its people`);
  const created = await api<OrgCreated>('POST', '/orgs', {
    name: WORKSPACE_NAME,
    purpose: 'Northline makes scheduling software for small service teams.',
    vocabulary: 'startup',
    isPersonal: false,
  });
  const orgId = created.organization.id;
  await activateDocketPro(api, apiOrigin, orgId);
  const actors: Record<string, string> = { jordan: created.ownerActorId };
  for (const [key, displayName, title] of PEOPLE) {
    const member = await api<{ actorId: string }>('POST', `/orgs/${orgId}/members`, {
      displayName,
      title,
      affiliation: WORKSPACE_NAME,
    });
    actors[key] = member.actorId;
  }
  return {
    api,
    orgId,
    teamId: created.defaultTeam.id,
    actors: actors as Record<PersonKey, string>,
    ids: new Map(),
  };
}

/** The outcome, its three projects, and their tasks as one batch of canvas operations. */
function planOps({ actors, teamId }: Seeding): readonly Record<string, unknown>[] {
  const node = (ref: string, kind: string, parentRef: string | null, fields: object) => ({
    op: 'upsert_node',
    node: { ref, kind, parentRef, fields },
  });
  const ops: Record<string, unknown>[] = [
    node('outcome', 'initiative', null, {
      title: OUTCOME_TITLE,
      summary: OUTCOME_SUMMARY,
      description: `${OUTCOME_SUMMARY}\n\nWe are done when a ten-person team can start a Pro trial, invite colleagues, pay by card, and export their work without talking to us.`,
      ownerId: actors.robin,
      status: 'active',
      health: 'on_track',
      targetDate: '2026-02-13',
    }),
  ];
  for (const project of PLAN_PROJECTS) {
    ops.push(
      node(project.ref, 'project', 'outcome', {
        title: project.title,
        summary: project.summary,
        leadId: actors[project.lead],
        teamId,
        status: project.status,
        health: project.health,
        priority: project.priority,
        startDate: project.startDate,
        targetDate: project.targetDate,
      }),
    );
    for (const [ref, title, assignee, status, priority, dueDate] of project.tasks) {
      ops.push(
        node(ref, 'task', project.ref, {
          title,
          assigneeId: actors[assignee],
          teamId,
          status,
          priority,
          dueDate,
          ...(ref === 'csv-export' ? { description: CSV_EXPORT_DESCRIPTION } : {}),
        }),
      );
    }
  }
  ops.push({ op: 'add_edge', fromRef: 'team-subs', toRef: 'proration' });
  return ops;
}

/** Draft the outcome plan on the canvas and confirm every node into real work. */
async function buildOutcomePlan(seeding: Seeding): Promise<string> {
  const { api, orgId, ids } = seeding;
  log('drafting and confirming the outcome plan');
  const plan = await api<PlanOut>('POST', '/me/plans', {
    organizationId: orgId,
    title: OUTCOME_TITLE,
  });
  const drafted = await api<PlanOut>('PATCH', `/me/plans/${plan.id}`, {
    revision: plan.revision,
    ops: planOps(seeding),
  });
  const committed = await api<{ placed: { ref: string; id: string }[] }>(
    'POST',
    `/me/plans/${plan.id}/commit`,
    { refs: drafted.document.nodes.map((node) => node.ref) },
  );
  for (const placed of committed.placed) ids.set(placed.ref, placed.id);

  // Plan confirmation drops a project's start date, and a plan task node accepts no one-line
  // summary, so both are written onto the confirmed records afterwards.
  for (const project of PLAN_PROJECTS) {
    await api('PATCH', `/orgs/${orgId}/projects/${idOf(ids, project.ref)}`, {
      startDate: project.startDate,
      targetDate: project.targetDate,
      status: project.status,
      health: project.health,
    });
  }
  await api('PATCH', `/orgs/${orgId}/tasks/${idOf(ids, 'csv-export')}`, {
    summary: CSV_EXPORT_SUMMARY,
  });
  return plan.id;
}

/** Add the projects outside the plan, and block Jordan's release notes on the CSV export. */
async function addOtherWork({ api, orgId, teamId, actors, ids }: Seeding): Promise<void> {
  log('adding the projects outside the plan');
  for (const project of OTHER_PROJECTS) {
    const row = await api<{ id: string }>('POST', `/orgs/${orgId}/projects`, {
      name: project.title,
      summary: project.summary,
      teamId,
      leadId: actors[project.lead],
      status: project.status,
      health: project.health,
      priority: project.priority,
      startDate: project.startDate,
      targetDate: project.targetDate,
    });
    ids.set(project.ref, row.id);
    for (const [ref, title, assignee, state, priority, dueDate] of project.tasks) {
      const task = await api<{ id: string }>('POST', `/orgs/${orgId}/tasks`, {
        title,
        teamId,
        projectId: row.id,
        assigneeId: actors[assignee],
        state,
        priority,
        dueDate,
      });
      ids.set(ref, task.id);
    }
  }
  await api('POST', `/orgs/${orgId}/tasks/${idOf(ids, 'release-notes')}/dependencies`, {
    blockingTaskId: idOf(ids, 'csv-export'),
  });
}

/** Save and accept Jordan's plan for the capture day, as the day planner would. */
async function planJordansDay({ api, orgId, ids }: Seeding): Promise<void> {
  log(`planning ${ACCOUNT_NAME}'s day for ${HUB_DATE}`);
  const day = await api<{ revision: number }>('GET', `/daily-plan/day/${HUB_DATE}`);
  const draft = {
    date: HUB_DATE,
    finishAt: localInstant(DAY_FINISH),
    mainTaskId: idOf(ids, 'csv-review'),
    tasks: DAY_BLOCKS.map(([ref, start, end], sort) => ({
      taskId: idOf(ids, ref),
      organizationId: orgId,
      plannedMinutes: minutesBetween(start, end),
      sort,
      selectionSource: 'explicit',
      durationSource: 'edited',
      durationResolved: true,
    })),
    sessions: DAY_BLOCKS.map(([ref, start, end], index) => ({
      id: `block-${String(index + 1)}`,
      startsAt: localInstant(start),
      endsAt: localInstant(end),
      allocations: [{ taskId: idOf(ids, ref), plannedMinutes: minutesBetween(start, end) }],
      pinned: true,
      placementSource: 'manual',
    })),
    settings: { startAt: localInstant(DAY_START), bufferPercent: 15 },
  };
  const saved = await api<{ revision: number }>('PUT', `/daily-plan/day/${HUB_DATE}/draft`, {
    draft,
    resumeStep: 'review_plan',
    expectedRevision: day.revision,
  });
  await api('POST', `/daily-plan/day/${HUB_DATE}/confirm`, { expectedRevision: saved.revision });
}

/**
 * Move every stamp the seed made onto the weeks before the capture day, so creation dates and the
 * activity feed agree with the demo clock. Runs last, once every record exists.
 */
async function backdateHistory(demoApi: Api, orgId: string): Promise<void> {
  log('moving the seeded history onto the weeks before the capture day');
  const moved = await demoApi<{ tables: Record<string, number>; skipped: Record<string, string> }>(
    'POST',
    `/orgs/${orgId}/backdate`,
    { startAt: HISTORY_START, endAt: localInstant(HISTORY_END) },
  );
  const rows = Object.values(moved.tables).reduce((sum, count) => sum + count, 0);
  log(`moved ${String(rows)} rows across ${String(Object.keys(moved.tables).length)} tables`);
}

async function main(): Promise<void> {
  const session = process.argv
    .slice(2)
    .map((arg) => /^--session=(.+)$/.exec(arg)?.[1])
    .find((value) => value !== undefined);
  if (!session) throw new Error('Pass --session=<storageState.json> from dev-session.ts.');
  const statePath = resolve(session);
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    cookies: { name: string; value: string }[];
  };
  const meta = JSON.parse(readFileSync(`${statePath}.meta.json`, 'utf8')) as { baseURL: string };
  const webOrigin = process.env['APP_URL'] ?? meta.baseURL;
  const apiOrigin = process.env['API_URL'];
  if (!apiOrigin) throw new Error('Set API_URL to the dev stack API origin.');
  assertLocalAuditOrigins({ apiOrigin, webOrigin });
  const cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  const seeding = await createWorkspace(apiClient(apiOrigin, webOrigin, cookie), apiOrigin);
  const planId = await buildOutcomePlan(seeding);
  await addOtherWork(seeding);
  await planJordansDay(seeding);
  await backdateHistory(apiClient(apiOrigin, webOrigin, cookie, '/internal/demo'), seeding.orgId);

  const { ids } = seeding;
  const result = {
    orgId: seeding.orgId,
    planId,
    initiativeId: idOf(ids, 'outcome'),
    taskId: idOf(ids, 'csv-export'),
    projectIds: Object.fromEntries(
      [...PLAN_PROJECTS, ...OTHER_PROJECTS].map(({ ref }) => [ref, idOf(ids, ref)]),
    ),
    hubDate: HUB_DATE,
  };
  writeFileSync(`${statePath}.collateral.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
}

main().catch((error: unknown) => {
  console.error('[collateral-seed] failed:', error);
  process.exit(1);
});
