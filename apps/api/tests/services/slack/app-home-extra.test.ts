import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import { appProvenance, runWithProvenance } from '../../../src/lib/provenance/context';
import {
  APP_HOME_MODAL_IDS,
  buildAppHomeView,
  loadActiveUserTimer,
  loadAppHomeSnapshot,
  publishAppHome,
  resolveSlackCaller,
  signAppHomeToken,
  verifyAppHomeToken,
  type AppHomeSnapshot,
} from '../../../src/services/slack/app-home';
import {
  buildContextReplyModal,
  buildDeferReasonModal,
  buildDelegateModal,
  buildQuestionModal,
  buildWorkReplyModal,
  readSelectedUserValue,
  readSelectValue,
  readTextValue,
} from '../../../src/services/slack/app-home-modals';
import { createTimeRecord } from '../../../src/time/commands/create';
import { getDb, one } from '../../support/routes-harness';
import { seedSlackWorkspace } from './app-home-fixtures';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-for-app-home-tokens-0123456789';
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Slack App Home helpers, views, and modals', () => {
  it('verifies token guards, missing secrets, caller resolution, timers, and snapshots', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm6');
    const now = new Date();

    const originalSecret = process.env['BETTER_AUTH_SECRET'];
    try {
      delete process.env['BETTER_AUTH_SECRET'];
      expect(() =>
        signAppHomeToken({
          kind: 'since_seen',
          userId: ws.ownerUserId,
          through: now.toISOString(),
        }),
      ).toThrow(TypeError);
    } finally {
      process.env['BETTER_AUTH_SECRET'] = originalSecret;
    }

    expect(verifyAppHomeToken('no-dot-here')).toBeNull();
    expect(verifyAppHomeToken('body.')).toBeNull();
    const validTok = signAppHomeToken(
      { kind: 'since_seen', userId: ws.ownerUserId, through: now.toISOString() },
      now.getTime(),
    );
    const [body] = validTok.split('.');
    expect(verifyAppHomeToken(`${body}.short`)).toBeNull();
    expect(verifyAppHomeToken(`${body}.${'a'.repeat(43)}`)).toBeNull();
    expect(verifyAppHomeToken(validTok, now.getTime() + 8 * 24 * 60 * 60_000)).toBeNull();

    const { createHmac } = await import('node:crypto');
    const signBody = (raw: string): string => {
      const encoded = Buffer.from(raw, 'utf8').toString('base64url');
      const sig = createHmac('sha256', originalSecret ?? '')
        .update(encoded, 'utf8')
        .digest('base64url');
      return `${encoded}.${sig}`;
    };
    expect(verifyAppHomeToken(signBody('{not-json'))).toBeNull();
    expect(
      verifyAppHomeToken(signBody(JSON.stringify({ exp: now.getTime() + 60_000, kind: 'bogus' }))),
    ).toBeNull();

    expect(await resolveSlackCaller('T-MISSING', ws.ownerSlackId)).toBeNull();
    expect(await resolveSlackCaller(ws.teamId, 'U-MISSING')).toBeNull();
    const otherUserId = one(
      await db
        .insert(schema.user)
        .values({ name: 'NoActor', email: `noactor-${Date.now()}@test.local`, emailVerified: true })
        .returning({ id: schema.user.id }),
    ).id;
    await db.insert(schema.account).values({
      accountId: 'U-NO-ACTOR-hm6',
      providerId: 'slack',
      userId: otherUserId,
      accessToken: 'sealed',
      scope: 'users.profile:write',
    });
    expect(await resolveSlackCaller(ws.teamId, 'U-NO-ACTOR-hm6')).toBeNull();

    expect(await loadActiveUserTimer(ws.ownerUserId)).toBeNull();
    await runWithProvenance(appProvenance('home'), () =>
      createTimeRecord(ws.ownerUserId, {
        startNow: true,
        context: { organizationId: ws.orgId, label: 'Standalone timer', contextualRefs: [] },
      }),
    );
    expect((await loadActiveUserTimer(ws.ownerUserId))?.title).toBe('Standalone timer');

    const noHubSnap = await loadAppHomeSnapshot(otherUserId);
    expect(noHubSnap.timezone).toBe('UTC');

    const slack = new MockSlackClient();
    await publishAppHome({
      userId: ws.ownerUserId,
      slackUserId: ws.ownerSlackId,
      slackClient: slack,
      options: { now },
    });
    expect(slack.calls.some((c) => c.method === 'views.publish')).toBe(true);
  });

  it('renders empty, active timer, planned overflow, optional item fields, and since variants', () => {
    const now = new Date();
    const emptySnapshot: AppHomeSnapshot = {
      userId: 'u-view-1',
      date: '2026-12-29',
      timezone: 'UTC',
      now,
      activeTimer: null,
      today: {
        date: '2026-12-29',
        planState: 'accepted',
        plan: [],
        focus: { now: null, after: null },
        calendar: [],
      } as unknown as AppHomeSnapshot['today'],
      needsYou: { items: [], total: 0 },
      working: { items: [], total: 0 },
      since: { items: [], total: 0, newest: null } as unknown as AppHomeSnapshot['since'],
    };

    const emptyView = buildAppHomeView(emptySnapshot);
    const emptyText = JSON.stringify(emptyView);
    expect(emptyText).toContain('Your accepted plan for today is clear.');
    expect(emptyText).toContain('Nothing is waiting on your decision or reply right now.');
    expect(emptyText).toContain('No agents are running or holding claims right now.');
    expect(emptyText).toContain('You are caught up across your workspaces.');
    expect(emptyText).toContain('0 active sessions · 0 claimed tasks · 0 latticeQueued');

    const richSnapshot: AppHomeSnapshot = {
      userId: 'u-view-2',
      date: '2026-12-29',
      timezone: 'UTC',
      now,
      activeTimer: {
        timeRecordId: 'tr-1',
        taskId: 't-1',
        organizationId: 'org-1',
        title: 'Write docs',
        startedAt: new Date(now.getTime() - 12 * 60_000),
      },
      today: {
        date: '2026-12-29',
        planState: 'accepted',
        plan: [
          { id: 'p1', title: 'Block 1', planStatus: 'planned', reason: 'Deadline soon' },
          { id: 'p2', title: 'Block 2', planStatus: 'planned', reason: null },
          { id: 'p3', title: 'Block 3', planStatus: 'planned' },
          { id: 'p4', title: 'Block 4', planStatus: 'planned' },
          { id: 'p5', title: 'Block 5', planStatus: 'planned' },
          { id: 'p6', title: 'Block 6', planStatus: 'planned' },
        ],
        focus: { now: null, after: null },
        calendar: [],
      } as unknown as AppHomeSnapshot['today'],
      needsYou: {
        total: 8,
        items: [
          {
            kind: 'decision',
            sessionId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
            proposalGroupId: 'grp-1',
            executorKind: 'athena',
            organizationId: null,
            agent: { name: 'Athena' },
            task: null,
            rationale: null,
            deferCount: 2,
            items: [{ id: 'a1' }, { id: 'a2' }],
          },
          {
            kind: 'question',
            organizationId: 'org-1',
            agent: { name: 'Athena' },
            question: {
              id: 'q-1',
              question: 'Confirm?',
              timeSensitive: false,
              expiresAt: now.toISOString(),
              task: { id: 't-q', title: 'Q Task' },
              spec: { kind: 123 },
            },
          },
          {
            kind: 'question',
            organizationId: 'org-1',
            agent: { name: 'Athena' },
            question: {
              id: 'q-2',
              question: 'Pick?',
              timeSensitive: false,
              expiresAt: now.toISOString(),
              task: { id: 't-q2', title: 'Q Task 2' },
              spec: { kind: 'confirm' },
            },
          },
          {
            kind: 'review',
            claimId: 'cl-1',
            organizationId: 'org-1',
            agent: { name: 'Codex' },
            task: { id: 't-r', title: 'Rev Task' },
            summary: null,
          },
          {
            kind: 'context_request',
            requestId: 'ctx-1',
            organizationId: 'org-1',
            title: 'Ctx Task',
            agent: { name: 'Codex' },
            from: { name: 'Alice' },
            note: null,
          },
        ],
      } as unknown as AppHomeSnapshot['needsYou'],
      working: {
        total: 1,
        latticeQueued: 3,
        items: [
          {
            sessionId: 's-1',
            executorKind: 'athena',
            organizationId: 'org-1',
            status: 'running',
            agent: { name: 'Athena' },
            task: null,
            currentStep: null,
          },
        ],
        claims: [
          {
            claimId: 'c-1',
            agent: { name: 'Runner' },
            task: { id: 't-c', title: 'Claimed One' },
            lastActivityAt: now.toISOString(),
          },
        ],
      } as unknown as AppHomeSnapshot['working'],
      since: {
        total: 2,
        newest: null,
        items: [
          {
            organizationId: 'org-1',
            risk: true,
            eventCount: 1,
            headline: 'Deadline slipped',
            subject: { kind: 'project', docketId: null, title: 'Launch Project' },
          },
          {
            organizationId: 'org-1',
            risk: false,
            eventCount: 3,
            headline: 'Three updates',
            subject: { kind: 'work_item', docketId: 't-s2', title: 'Task Story' },
          },
        ],
      } as unknown as AppHomeSnapshot['since'],
    };

    const richView = buildAppHomeView(richSnapshot, {
      webOrigin: 'https://app.docket.test',
      nowMs: now.getTime(),
    });
    const richText = JSON.stringify(richView);
    expect(richText).toContain('Focusing now:');
    expect(richText).toContain('1 more planned blocks in Docket.');
    expect(richText).toContain('Deadline soon');
    expect(richText).toContain('3 more items waiting');
    expect(richText).toContain('Next deferral requires a private reason.');
    expect(richText).toContain('Athena proposal');
    expect(richText).toContain('proposed 2 actions.');
    expect(richText).toContain('1 active session · 1 claimed task · 3 latticeQueued');
    expect(richText).toContain('At risk · Launch Project');
    expect(richText).toContain('(1 event)');
    expect(richText).toContain('(3 events)');
  });

  it('builds all App Home modals and safely reads modal state values', () => {
    const now = new Date();
    const reviewModal = buildWorkReplyModal(
      { kind: 'work_reply', userId: 'u1', claimId: 'c1', itemKind: 'review', title: 'Rev' },
      now.getTime(),
    );
    expect(JSON.stringify(reviewModal)).toContain('Send back with feedback');
    const blockedModal = buildWorkReplyModal(
      { kind: 'work_reply', userId: 'u1', claimId: 'c1', itemKind: 'blocked', title: 'Blk' },
      now.getTime(),
    );
    expect(JSON.stringify(blockedModal)).toContain('Answer agent');
    expect(
      buildQuestionModal(
        {
          kind: 'question',
          userId: 'u1',
          elicitationId: 'e1',
          questionText: 'Q?',
          specKind: 'text',
        },
        now.getTime(),
      )['callback_id'],
    ).toBe(APP_HOME_MODAL_IDS.question);
    expect(
      buildContextReplyModal(
        { kind: 'context_reply', userId: 'u1', requestId: 'r1', title: 'Ctx' },
        now.getTime(),
      )['callback_id'],
    ).toBe(APP_HOME_MODAL_IDS.contextReply);
    expect(
      buildDelegateModal(
        { kind: 'delegate', userId: 'u1', itemRefJson: '{}', organizationId: 'o1', title: 'Del' },
        now.getTime(),
      )['callback_id'],
    ).toBe(APP_HOME_MODAL_IDS.delegate);
    expect(
      buildDeferReasonModal(
        { kind: 'defer', userId: 'u1', itemRefJson: '{}', title: 'Def', expiresAt: null },
        now,
        now.getTime(),
      )['callback_id'],
    ).toBe(APP_HOME_MODAL_IDS.deferReason);

    const state = {
      b: {
        okText: { value: '  hello  ' },
        emptyText: { value: '   ' },
        numText: { value: 123 },
        notObj: 'raw',
        okSelect: { selected_option: { value: 'blocked' } },
        emptySelect: { selected_option: { value: '' } },
        badSelectOpt: { selected_option: 'nope' },
        noSelectOpt: {},
        okUser: { selected_user: 'U-123' },
        emptyUser: { selected_user: '' },
      },
    };
    expect(readTextValue(state, 'missing', 'x')).toBeNull();
    expect(readTextValue(state, 'b', 'notObj')).toBeNull();
    expect(readTextValue(state, 'b', 'numText')).toBeNull();
    expect(readTextValue(state, 'b', 'emptyText')).toBeNull();
    expect(readTextValue(state, 'b', 'okText')).toBe('hello');

    expect(readSelectValue(state, 'missing', 'x')).toBeNull();
    expect(readSelectValue(state, 'b', 'notObj')).toBeNull();
    expect(readSelectValue(state, 'b', 'noSelectOpt')).toBeNull();
    expect(readSelectValue(state, 'b', 'badSelectOpt')).toBeNull();
    expect(readSelectValue(state, 'b', 'emptySelect')).toBeNull();
    expect(readSelectValue(state, 'b', 'okSelect')).toBe('blocked');

    expect(readSelectedUserValue(state, 'missing', 'x')).toBeNull();
    expect(readSelectedUserValue(state, 'b', 'notObj')).toBeNull();
    expect(readSelectedUserValue(state, 'b', 'emptyUser')).toBeNull();
    expect(readSelectedUserValue(state, 'b', 'okUser')).toBe('U-123');
  });
});
