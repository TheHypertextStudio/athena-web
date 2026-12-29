/**
 * `@docket/api` — Branch coverage tests for `capture-modal.ts` and `capture.ts`.
 */
import type { Database } from '@docket/db';
import { MockSlackClient } from '@docket/integrations';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeResourceSubject: vi.fn(),
  recordTaskChanges: vi.fn(),
  enqueueSearchUpsert: vi.fn(),
  resolveLandingTarget: vi.fn(),
  landingStatus: vi.fn(),
}));

vi.mock('../../../src/content/resource-subject', () => ({
  authorizeResourceSubject: mocks.authorizeResourceSubject,
}));
vi.mock('../../../src/lib/task-audit', () => ({
  recordTaskChanges: mocks.recordTaskChanges,
}));
vi.mock('../../../src/search/write-through', () => ({
  enqueueSearchUpsert: mocks.enqueueSearchUpsert,
}));
vi.mock('../../../src/lib/task-landing', () => ({
  resolveLandingTarget: mocks.resolveLandingTarget,
}));
vi.mock('../../../src/lib/work-status', () => ({
  landingStatus: mocks.landingStatus,
}));

import { NotFoundError, ValidationError } from '../../../src/error';
import {
  buildQuickCaptureModalView,
  openQuickCaptureModal,
  parseQuickCaptureSubmission,
  QUICK_CAPTURE_ACTION_IDS,
  submitQuickCaptureModal,
  type QuickCaptureModalInput,
  type QuickCaptureSourceMessage,
  type QuickCaptureSubmission,
} from '../../../src/services/slack/capture';

type FakeRow = Record<string, unknown>;

interface CaptureStore {
  tables: Record<string, FakeRow[]>;
  emptyInsertTables: Set<string>;
}

function makeCaptureStore(): CaptureStore {
  return {
    tables: {
      task: [],
      attachment: [],
      external_actor: [],
      source_person_reference: [],
      hub: [{ id: 'hub_1', userId: 'user_1' }],
      daily_plan_item: [],
      team: [{ id: 'team_events', organizationId: 'org_1', name: 'Events' }],
      project: [{ id: 'proj_q1', organizationId: 'org_1', archivedAt: null }],
      program: [{ id: 'prog_1', organizationId: 'org_1', archivedAt: null }],
      actor: [{ id: 'act_priya', organizationId: 'org_1' }],
      slack_channel_binding: [
        {
          organizationId: 'org_1',
          teamId: 'T123',
          channelId: 'C456',
          channelName: 'q1-launch',
          targetKind: 'project',
          targetId: 'proj_q1',
          broadcastMode: 'contextual',
        },
      ],
    },
    emptyInsertTables: new Set(),
  };
}

function tableName(table: unknown): string {
  const sym = Object.getOwnPropertySymbols(table as object).find((s) =>
    s.toString().includes('Name'),
  );
  return sym ? String((table as Record<symbol, unknown>)[sym]) : '';
}

function createCaptureDb(store: CaptureStore): Database {
  let seq = 0;
  const rowsFor = (name: string): FakeRow[] => (store.tables[name] ??= []);
  const fake = {
    select: () => ({
      from: (tbl: unknown) => {
        const rows = [...rowsFor(tableName(tbl))];
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: (n: number) => Promise.resolve(rows.slice(0, n)),
          then: <T>(resolve: (val: FakeRow[]) => T): T => resolve(rows),
        };
        return chain;
      },
    }),
    insert: (tbl: unknown) => ({
      values: (vals: FakeRow) => {
        const name = tableName(tbl);
        const target = rowsFor(name);
        const row: FakeRow = {
          id: `${name}_${String(++seq)}`,
          archivedAt: null,
          createdAt: new Date('2026-12-29T00:00:00.000Z'),
          updatedAt: new Date('2026-12-29T00:00:00.000Z'),
          actorId: null,
          ...vals,
        };
        const returnRows = (): Promise<FakeRow[]> => {
          if (store.emptyInsertTables.has(name)) return Promise.resolve([]);
          target.push(row);
          return Promise.resolve([row]);
        };
        return {
          returning: returnRows,
          onConflictDoUpdate: () => ({ returning: returnRows }),
          then: <T>(resolve: (val: undefined) => T): T => {
            target.push(row);
            return resolve(undefined);
          },
        };
      },
    }),
    update: (tbl: unknown) => ({
      set: (patch: FakeRow) => ({
        where: () => {
          for (const row of rowsFor(tableName(tbl))) Object.assign(row, patch);
          return Promise.resolve([]);
        },
      }),
    }),
  };
  return fake as unknown as Database;
}

const BASE_SOURCE: QuickCaptureSourceMessage = {
  integrationId: 'int_slack_1',
  organizationId: 'org_1',
  organizationName: 'Hypertext Studio',
  teamId: 'T123',
  channelId: 'C456',
  channelName: 'q1-launch',
  sourceMessageTs: '1700000100.000200',
  threadTs: '1700000000.000100',
  messageText: 'Ship the landing page copy',
  permalink: 'https://slack.example/archives/C456/p1700000100000200',
  authorSlackUserId: 'U_PRIYA',
  authorDisplayName: 'Priya Patel',
  replyCount: 2,
  isSlackConnect: false,
};

function makeInput(overrides: Partial<QuickCaptureModalInput> = {}): QuickCaptureModalInput {
  return {
    source: BASE_SOURCE,
    workspaces: [{ id: 'org_1', label: 'Hypertext Studio' }],
    teams: [{ id: 'team_events', label: 'Events' }],
    broadcastSlot: {
      channelName: 'q1-launch',
      preselected: false,
      disabled: false,
      reason: 'Unchecked: default thread reply',
    },
    ...overrides,
  };
}

function makeSubmission(
  overrides: Partial<QuickCaptureSubmission> = {},
  metaOverrides: Partial<QuickCaptureSubmission['metadata']> = {},
): QuickCaptureSubmission {
  return {
    title: 'Capture task',
    workspaceId: 'org_1',
    teamId: 'team_events',
    parentKind: null,
    parentId: null,
    assigneeId: null,
    priority: 'medium',
    dueDate: null,
    addToToday: false,
    broadcastCard: false,
    metadata: {
      integrationId: 'int_slack_1',
      organizationId: 'org_1',
      teamId: 'T123',
      channelId: 'C456',
      channelName: 'q1-launch',
      sourceMessageTs: '1700000100.000200',
      threadTs: '1700000000.000100',
      permalink: 'https://slack.example/archives/C456/p1700000100000200',
      authorSlackUserId: 'U_PRIYA',
      authorDisplayName: 'Priya Patel',
      sourceMessageText: 'Ship the landing page copy',
      replyCount: 1,
      isSlackConnect: false,
      broadcastDisabled: false,
      broadcastReason: 'Unchecked: default thread reply',
      idempotencyKey: 'int_slack_1:T123:C456:1700000100.000200',
      ...metaOverrides,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorizeResourceSubject.mockResolvedValue(undefined);
  mocks.recordTaskChanges.mockResolvedValue(undefined);
  mocks.enqueueSearchUpsert.mockResolvedValue(undefined);
  mocks.landingStatus.mockResolvedValue({
    id: 'st_todo',
    key: 'todo',
    name: 'To do',
    description: null,
    category: 'unstarted',
    position: 'a0',
    isDefault: true,
    teamId: null,
  });
  mocks.resolveLandingTarget.mockResolvedValue({
    teamId: 'team_events',
    state: 'todo',
    statusId: 'st_todo',
    assigneeId: 'act_priya',
    cycleId: null,
  });
});

describe('capture-modal branches', () => {
  it('handles missing optional source fields, team bindings, initiative/program labels, and unmatched defaults', () => {
    const view = buildQuickCaptureModalView(
      makeInput({
        source: {
          ...BASE_SOURCE,
          sourceMessageTs: 'not-a-ts',
          permalink: null,
          authorSlackUserId: null,
          authorDisplayName: null,
        },
        channelBinding: {
          targetKind: 'team',
          targetId: 'team_events',
          channelName: 'events',
          broadcastMode: 'always_thread',
        },
        teams: [],
        parents: [{ kind: 'program', id: 'prog_1', label: 'Core Program' }],
        assignees: [{ id: 'act_1', label: 'Sam' }],
        defaultWorkspaceId: 'missing_ws',
        defaultParentValue: 'project:missing',
        defaultAssigneeId: 'missing_actor',
        defaultPriority: 'urgent',
        defaultDueDate: '2027-03-01',
      }),
    );

    const serialized = JSON.stringify(view['blocks']);
    expect(serialized).toContain('Unknown author');
    expect(serialized).toContain('Permalink unavailable');
    expect(serialized).toContain('not-a-ts');
    expect(serialized).toContain('2027-03-01');
    expect(serialized).toContain('Urgent');
    expect(serialized).toContain('Hypertext Studio');

    const initView = buildQuickCaptureModalView(
      makeInput({
        channelBinding: {
          targetKind: 'initiative',
          targetId: 'init_1',
          channelName: 'init-room',
          broadcastMode: 'contextual',
        },
        defaultParentValue: 'initiative:init_1',
        parents: [{ kind: 'initiative', id: 'init_1', label: 'Q1 Growth' }],
      }),
    );
    expect(JSON.stringify(initView['blocks'])).toContain('Initiative (optional)');

    const progView = buildQuickCaptureModalView(
      makeInput({
        channelBinding: {
          targetKind: 'program',
          targetId: 'prog_1',
          channelName: 'prog-room',
          broadcastMode: 'contextual',
        },
        parents: [{ kind: 'program', id: 'prog_1', label: 'Core Program' }],
      }),
    );
    expect(JSON.stringify(progView['blocks'])).toContain('Program (optional)');
  });

  it('opens modal via DB channel defaults, resolveBroadcastSlot, and default fallback slot', async () => {
    const store = makeCaptureStore();
    const database = createCaptureDb(store);
    const slackClient = new MockSlackClient();

    const missingEmoji = await openQuickCaptureModal({
      triggerKind: 'reaction_added',
      triggerId: 'trig_0',
      source: BASE_SOURCE,
      slackClient,
      workspaces: [{ id: 'org_1', label: 'Org' }],
      teams: [{ id: 'team_events', label: 'Events' }],
      database,
    });
    expect(missingEmoji).toEqual({ opened: false, reason: 'emoji_not_configured' });

    const withResolver = await openQuickCaptureModal({
      triggerKind: 'message_shortcut',
      triggerId: 'trig_1',
      source: BASE_SOURCE,
      slackClient,
      vocabulary: { preset: 'startup' },
      workspaces: [{ id: 'org_1', label: 'Org' }],
      teams: [{ id: 'team_events', label: 'Events' }],
      parents: [{ kind: 'project', id: 'proj_q1', label: 'Q1' }],
      assignees: [{ id: 'act_priya', label: 'Priya' }],
      defaultAssigneeId: 'act_priya',
      resolveBroadcastSlot: ({ channelBinding }) => ({
        channelName: channelBinding?.channelName ?? 'fallback',
        preselected: false,
        disabled: false,
        reason: 'Resolved dynamically',
      }),
      database,
    });
    expect(withResolver.opened).toBe(true);
    expect(withResolver.channelBinding?.targetId).toBe('proj_q1');

    store.tables['slack_channel_binding'] = [];
    const withoutBinding = await openQuickCaptureModal({
      triggerKind: 'message_shortcut',
      triggerId: 'trig_2',
      source: BASE_SOURCE,
      slackClient,
      workspaces: [{ id: 'org_1', label: 'Org' }],
      teams: [{ id: 'team_events', label: 'Events' }],
      database,
    });
    expect(withoutBinding.opened).toBe(true);
    expect(withoutBinding.channelBinding).toBeNull();
  });

  it('parses edge-case submission payloads and rejects missing metadata', () => {
    expect(() => parseQuickCaptureSubmission({})).toThrow(ValidationError);

    const view = buildQuickCaptureModalView(makeInput());
    expect(() =>
      parseQuickCaptureSubmission({
        private_metadata: view['private_metadata'],
        state: { values: 'not-an-object' },
      }),
    ).toThrow(ValidationError);
    expect(() =>
      parseQuickCaptureSubmission({
        private_metadata: view['private_metadata'],
        state: 'not-an-object',
      }),
    ).toThrow(ValidationError);
  });

  it('handles invalid parent values, missing blocks, unknown priority, due date, and checkbox state', () => {
    const view = buildQuickCaptureModalView(makeInput());
    const ids = QUICK_CAPTURE_ACTION_IDS;

    const parsedInvalidParent = parseQuickCaptureSubmission({
      private_metadata: view['private_metadata'],
      state: {
        values: {
          [ids.titleBlock]: { [ids.titleAction]: { value: 'Fix layout' } },
          [ids.parentBlock]: { [ids.parentAction]: { selected_option: { value: 'nocolon' } } },
          [ids.priorityBlock]: { [ids.priorityAction]: { selected_option: { value: 'critical' } } },
          [ids.dueDateBlock]: { [ids.dueDateAction]: { selected_date: '2027-02-20' } },
          [ids.assigneeBlock]: { [ids.assigneeAction]: { selected_option: 'bad' } },
          [ids.broadcastBlock]: { [ids.broadcastAction]: { selected_options: 'not-array' } },
        },
      },
    });
    expect(parsedInvalidParent).toMatchObject({
      parentId: null,
      priority: 'none',
      dueDate: '2027-02-20',
      assigneeId: null,
      broadcastCard: false,
    });

    for (const badParent of [':id', 'project:', 'task:t1']) {
      const parsed = parseQuickCaptureSubmission({
        private_metadata: view['private_metadata'],
        state: {
          values: {
            [ids.titleBlock]: { [ids.titleAction]: { value: 'Check parent' } },
            [ids.parentBlock]: { [ids.parentAction]: { selected_option: { value: badParent } } },
            [ids.workspaceBlock]: 'bad-block',
            [ids.teamBlock]: { [ids.teamAction]: 'bad-field' },
          },
        },
      });
      expect(parsed).toMatchObject({ parentId: null, workspaceId: 'org_1', teamId: null });
    }

    const parsedProgram = parseQuickCaptureSubmission({
      private_metadata: view['private_metadata'],
      state: {
        values: {
          [ids.titleBlock]: { [ids.titleAction]: { value: 'Program task' } },
          [ids.parentBlock]: {
            [ids.parentAction]: { selected_option: { value: 'program:prog_1' } },
          },
        },
      },
    });
    expect(parsedProgram).toMatchObject({ parentKind: 'program', parentId: 'prog_1' });
  });
});

describe('capture.ts submission branches', () => {
  it('handles long snippets, existing externalActor, no author, empty returning, missing hub, existing daily plan item, and default todayDate', async () => {
    const store = makeCaptureStore();
    store.tables['external_actor']?.push({
      id: 'ext_existing',
      organizationId: 'org_1',
      integrationId: 'int_slack_1',
      externalId: 'U_PRIYA',
      displayName: 'Priya Patel',
      actorId: null,
    });
    store.tables['hub'] = [];
    const res = await submitQuickCaptureModal({
      submission: makeSubmission(
        {
          workspaceId: '',
          teamId: null,
          parentKind: 'program',
          parentId: 'prog_1',
          assigneeId: 'act_priya',
          dueDate: '2027-04-10',
          addToToday: true,
        },
        { sourceMessageText: 'word '.repeat(90), authorDisplayName: null },
      ),
      actorId: 'act_priya',
      userId: 'user_1',
      database: createCaptureDb(store),
    });
    expect(res.deduplicated).toBe(false);
    expect(res.addedToToday).toBe(false);
    expect(res.task.programId).toBe('prog_1');
    expect(res.task.assigneeId).toBe('act_priya');
    expect(res.task.dueDate).toBeInstanceOf(Date);
    expect(String((res.attachment.metadata as FakeRow)['snippet'])).toContain('…');

    const storeNoAuthor = makeCaptureStore();
    storeNoAuthor.tables['attachment']?.push({
      id: 'att_other',
      organizationId: 'org_1',
      sourceIntegrationId: 'int_slack_1',
      kind: 'slack_thread',
      externalId: 'T123:C456:1700000000.000100',
      subjectType: 'task',
      subjectId: 'missing_task',
      archivedAt: null,
      metadata: { idempotencyKey: 'int_slack_1:T123:C456:1700000100.000200' },
    });
    storeNoAuthor.tables['daily_plan_item']?.push({
      id: 'dpi_existing',
      hubId: 'hub_1',
      refOrganizationId: 'org_1',
      refTaskId: 'task_1',
      date: '2027-01-01',
    });
    const resNoAuthor = await submitQuickCaptureModal({
      submission: makeSubmission(
        { parentKind: 'initiative', parentId: 'init_1', dueDate: 'invalid-date', addToToday: true },
        { authorSlackUserId: null, broadcastDisabled: true },
      ),
      actorId: 'act_priya',
      userId: 'user_1',
      todayDate: '2027-01-01',
      database: createCaptureDb(storeNoAuthor),
    });
    expect(resNoAuthor.sourcePersonId).toBeNull();
    expect(resNoAuthor.addedToToday).toBe(false);
    expect(resNoAuthor.task.dueDate).toBeNull();
    expect(resNoAuthor.captureMetadata.shouldBroadcast).toBe(false);

    for (const tbl of ['external_actor', 'source_person_reference']) {
      const s = makeCaptureStore();
      s.emptyInsertTables.add(tbl);
      const out = await submitQuickCaptureModal({
        submission: makeSubmission(),
        actorId: 'act_priya',
        userId: 'user_1',
        database: createCaptureDb(s),
      });
      expect(out.sourcePersonId).toBeNull();
    }
  });

  it('rejects missing team, landing target, project, program, and assignee', async () => {
    const emptyStore = makeCaptureStore();
    for (const tbl of ['team', 'project', 'program', 'actor']) emptyStore.tables[tbl] = [];
    const database = createCaptureDb(emptyStore);
    const submit = (override: Partial<QuickCaptureSubmission>): Promise<unknown> =>
      submitQuickCaptureModal({
        submission: makeSubmission(override),
        actorId: 'act_priya',
        userId: 'user_1',
        database,
      });

    mocks.resolveLandingTarget.mockResolvedValueOnce(null);
    const cases: Partial<QuickCaptureSubmission>[] = [
      { teamId: null },
      { teamId: 'missing_team' },
      { teamId: null, parentKind: 'project', parentId: 'missing_p' },
      { teamId: null, parentKind: 'program', parentId: 'missing_pg' },
      { teamId: null, assigneeId: 'missing_act' },
    ];
    for (const c of cases) await expect(submit(c)).rejects.toBeInstanceOf(NotFoundError);
  });
});
