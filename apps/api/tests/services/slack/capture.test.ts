/**
 * `@docket/api` — Quick Capture modal, custom emoji matching, idempotent submission,
 * and `slack_thread` attachment operation tests.
 */
import {
  MockSlackClient,
  SlackApiError,
  type InputBlock,
  type SlackBlock,
} from '@docket/integrations';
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

import { CapabilityError, ValidationError } from '../../../src/error';
vi.mock('../../../src/lib/slack-entitlements', () => ({
  assertSlackFeatureAllowed: vi.fn().mockResolvedValue(undefined),
}));
import {
  buildQuickCaptureModalView,
  fetchSlackThreadAttachmentMessages,
  matchesCaptureEmoji,
  normalizeEmojiName,
  openQuickCaptureModal,
  parseQuickCaptureSubmission,
  QUICK_CAPTURE_ACTION_IDS,
  QUICK_CAPTURE_CALLBACK_ID,
  replyToSlackThreadAttachment,
  resolveCaptureEmojis,
  submitQuickCaptureModal,
  unlinkSlackThreadAttachment,
  type QuickCaptureModalInput,
  type QuickCaptureSourceMessage,
} from '../../../src/services/slack/capture';
import { createFakeDb, makeStore, type FakeStore } from './capture-fake-db';

const SOURCE_MESSAGE: QuickCaptureSourceMessage = {
  integrationId: 'int_slack_1',
  organizationId: 'org_1',
  organizationName: 'Hypertext Studio',
  teamId: 'T123',
  channelId: 'C456',
  channelName: 'q1-launch',
  sourceMessageTs: '1700000100.000200',
  threadTs: '1700000000.000100',
  messageText: '<!channel> Confirm vendor booth manifest\nCheck freight cutoff date.',
  permalink: 'https://slack.example/archives/C456/p1700000100000200',
  authorSlackUserId: 'U_PRIYA',
  authorDisplayName: 'Priya Patel',
  replyCount: 2,
  isSlackConnect: false,
};

function makeModalInput(overrides: Partial<QuickCaptureModalInput> = {}): QuickCaptureModalInput {
  return {
    source: SOURCE_MESSAGE,
    vocabulary: { preset: 'marketing' },
    channelBinding: {
      targetKind: 'project',
      targetId: 'proj_q1',
      channelName: 'q1-launch',
      broadcastMode: 'contextual',
    },
    workspaces: [{ id: 'org_1', label: 'Hypertext Studio' }],
    teams: [{ id: 'team_events', label: 'Events' }],
    parents: [{ kind: 'project', id: 'proj_q1', label: 'Q1 Conference' }],
    assignees: [{ id: 'act_priya', label: 'Priya Patel' }],
    defaultAssigneeId: 'act_priya',
    broadcastSlot: {
      channelName: 'q1-launch',
      preselected: true,
      disabled: false,
      reason: 'Checked: fresh request in bound channel',
    },
    ...overrides,
  };
}

function seedThreadStore(isSlackConnect = false): FakeStore {
  const store = makeStore();
  store.tasks.push({ id: 'task_1', organizationId: 'org_1', title: 'Confirm booth manifest' });
  store.attachments.push({
    id: 'att_1',
    organizationId: 'org_1',
    subjectType: 'task',
    subjectId: 'task_1',
    kind: 'slack_thread',
    title: '#q1-launch thread',
    url: 'https://slack.example/archives/C456/p1700000100000200',
    sourceIntegrationId: 'int_slack_1',
    externalId: 'T123:C456:1700000000.000100',
    archivedAt: null,
    metadata: {
      teamId: 'T123',
      channelId: 'C456',
      channelName: 'q1-launch',
      threadTs: '1700000000.000100',
      sourceMessageTs: '1700000100.000200',
      permalink: 'https://slack.example/archives/C456/p1700000100000200',
      authorSlackUserId: 'U_PRIYA',
      authorDisplayName: 'Priya Patel',
      replyCount: 1,
      snippet: 'Confirm vendor booth manifest',
      isSlackConnect,
      linkedAt: '2026-12-29T00:00:00.000Z',
      idempotencyKey: 'int_slack_1:T123:C456:1700000100.000200',
    },
  });
  return store;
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

describe('emoji capture matching', () => {
  it('normalizes colons, whitespace, and casing', () => {
    expect(normalizeEmojiName(' :ShipIt: ')).toBe('shipit');
    expect(normalizeEmojiName('capture_custom')).toBe('capture_custom');
  });

  it('uses no forced single default emoji when nothing is configured', () => {
    expect(resolveCaptureEmojis({})).toEqual([]);
    expect(matchesCaptureEmoji('pushpin', {})).toBe(false);
    expect(matchesCaptureEmoji('ticket', { orgEmojis: [], userEmojis: [] })).toBe(false);
  });

  it('matches org standard and custom emojis plus skin-tone variants', () => {
    const config = { orgEmojis: [':docket_task:', 'thumbsup'] };
    expect(matchesCaptureEmoji('docket_task', config)).toBe(true);
    expect(matchesCaptureEmoji('thumbsup::skin-tone-3', config)).toBe(true);
    expect(matchesCaptureEmoji('eyes', config)).toBe(false);
  });

  it('lets user emoji overrides supersede org emojis', () => {
    const config = { orgEmojis: ['docket_task'], userEmojis: ['my_custom_pin'] };
    expect(matchesCaptureEmoji('my_custom_pin', config)).toBe(true);
    expect(matchesCaptureEmoji('docket_task', config)).toBe(false);
  });
});

function asInputBlock(block: SlackBlock | undefined): InputBlock | undefined {
  return block?.type === 'input' && 'label' in block && 'element' in block ? block : undefined;
}

function inputLabelText(block: SlackBlock | undefined): string | undefined {
  return asInputBlock(block)?.label.text;
}

function inputInitialValue(block: SlackBlock | undefined): string | undefined {
  const el = asInputBlock(block)?.element;
  return el?.type === 'plain_text_input' ? el.initial_value : undefined;
}

function checkboxInitialOptions(block: SlackBlock | undefined): unknown {
  const el = asInputBlock(block)?.element;
  return el?.type === 'checkboxes' ? el.initial_options : undefined;
}

describe('buildQuickCaptureModalView', () => {
  it('orders fields per brief and resolves labels via Organization.vocabulary', () => {
    const view = buildQuickCaptureModalView(makeModalInput());
    expect(view.callback_id).toBe(QUICK_CAPTURE_CALLBACK_ID);

    const blocks = view.blocks;
    const blockIds = blocks
      .map((b) => b.block_id)
      .filter((id): id is string => typeof id === 'string');
    const byId = (id: string) => blocks.find((b) => b.block_id === id);

    expect(blockIds).toEqual([
      QUICK_CAPTURE_ACTION_IDS.titleBlock,
      QUICK_CAPTURE_ACTION_IDS.workspaceBlock,
      QUICK_CAPTURE_ACTION_IDS.teamBlock,
      QUICK_CAPTURE_ACTION_IDS.parentBlock,
      QUICK_CAPTURE_ACTION_IDS.assigneeBlock,
      QUICK_CAPTURE_ACTION_IDS.priorityBlock,
      QUICK_CAPTURE_ACTION_IDS.dueDateBlock,
      QUICK_CAPTURE_ACTION_IDS.addToTodayBlock,
      QUICK_CAPTURE_ACTION_IDS.broadcastBlock,
    ]);

    expect(inputLabelText(byId(QUICK_CAPTURE_ACTION_IDS.teamBlock))).toBe('Squad');
    expect(inputLabelText(byId(QUICK_CAPTURE_ACTION_IDS.parentBlock))).toBe('Launch (optional)');
    expect(inputInitialValue(byId(QUICK_CAPTURE_ACTION_IDS.titleBlock))).toBe(
      '[channel] Confirm vendor booth manifest',
    );
    expect(checkboxInitialOptions(byId(QUICK_CAPTURE_ACTION_IDS.addToTodayBlock))).toBeUndefined();
    expect(
      Array.isArray(checkboxInitialOptions(byId(QUICK_CAPTURE_ACTION_IDS.broadcastBlock))),
    ).toBe(true);
    const serialized = JSON.stringify(blocks);
    expect(serialized).toContain('Checked: fresh request in bound channel');
    expect(serialized).toContain('Attached context preview');
    expect(serialized).toContain('#q1-launch');
    expect(serialized).toContain('Priya Patel');
    expect(serialized).not.toContain('Draft with Athena');
  });

  it('renders broadcast slot read-only when privacy block disables it', () => {
    const view = buildQuickCaptureModalView(
      makeModalInput({
        broadcastSlot: {
          channelName: 'q1-launch',
          preselected: true,
          disabled: true,
          reason: 'Unchecked: personal workspace',
        },
      }),
    );
    const blocks = view.blocks;
    const broadcastBlock = blocks.find(
      (b) => b.block_id === QUICK_CAPTURE_ACTION_IDS.broadcastBlock,
    );
    expect(broadcastBlock?.type).toBe('section');
    expect(
      broadcastBlock && 'element' in broadcastBlock ? broadcastBlock.element : undefined,
    ).toBeUndefined();
    expect(JSON.stringify(broadcastBlock)).toContain('Unchecked: personal workspace');
  });
});

describe('openQuickCaptureModal', () => {
  it('opens for docket_quick_capture message shortcut', async () => {
    const slackClient = new MockSlackClient();
    const result = await openQuickCaptureModal({
      triggerKind: 'message_shortcut',
      triggerId: 'trig_1',
      source: SOURCE_MESSAGE,
      slackClient,
      workspaces: [{ id: 'org_1', label: 'Hypertext Studio' }],
      teams: [{ id: 'team_events', label: 'Events' }],
      parents: [{ kind: 'project', id: 'proj_q1', label: 'Q1 Conference' }],
      database: createFakeDb(makeStore()),
    });
    expect(result.opened).toBe(true);
    expect(slackClient.calls[0]?.method).toBe('views.open');
  });

  it('skips unconfigured reactions and opens configured custom emojis', async () => {
    const slackClient = new MockSlackClient();
    const skipped = await openQuickCaptureModal({
      triggerKind: 'reaction_added',
      triggerId: 'trig_2',
      reactionName: 'wave',
      emojiConfig: { orgEmojis: ['custom_capture'] },
      source: SOURCE_MESSAGE,
      slackClient,
      workspaces: [{ id: 'org_1', label: 'Hypertext Studio' }],
      teams: [{ id: 'team_events', label: 'Events' }],
    });
    expect(skipped).toEqual({ opened: false, reason: 'emoji_not_configured' });

    const opened = await openQuickCaptureModal({
      triggerKind: 'reaction_added',
      triggerId: 'trig_3',
      reactionName: 'custom_capture',
      emojiConfig: { orgEmojis: [':custom_capture:'] },
      source: SOURCE_MESSAGE,
      slackClient,
      channelBinding: null,
      workspaces: [{ id: 'org_1', label: 'Hypertext Studio' }],
      teams: [{ id: 'team_events', label: 'Events' }],
    });
    expect(opened.opened).toBe(true);
    expect(slackClient.calls).toHaveLength(1);
  });
});

describe('submitQuickCaptureModal', () => {
  it('commits task, slack_thread attachment, daily_plan_item, and source-person idempotently', async () => {
    const store = makeStore();
    const database = createFakeDb(store);
    const modal = buildQuickCaptureModalView(makeModalInput());
    const ids = QUICK_CAPTURE_ACTION_IDS;
    const submission = parseQuickCaptureSubmission({
      private_metadata: modal.private_metadata,
      state: {
        values: {
          [ids.titleBlock]: { [ids.titleAction]: { value: 'Confirm booth manifest' } },
          [ids.workspaceBlock]: { [ids.workspaceAction]: { selected_option: { value: 'org_1' } } },
          [ids.teamBlock]: { [ids.teamAction]: { selected_option: { value: 'team_events' } } },
          [ids.parentBlock]: {
            [ids.parentAction]: { selected_option: { value: 'project:proj_q1' } },
          },
          [ids.priorityBlock]: { [ids.priorityAction]: { selected_option: { value: 'high' } } },
          [ids.addToTodayBlock]: {
            [ids.addToTodayAction]: { selected_options: [{ value: 'add_to_today' }] },
          },
          [ids.broadcastBlock]: {
            [ids.broadcastAction]: { selected_options: [{ value: 'yes' }] },
          },
        },
      },
    });

    const first = await submitQuickCaptureModal({
      submission,
      actorId: 'act_priya',
      userId: 'user_1',
      todayDate: '2026-12-29',
      database,
    });
    expect(first.deduplicated).toBe(false);
    expect(first.addedToToday).toBe(true);
    expect(first.task.title).toBe('Confirm booth manifest');
    // People read the description, so it is a plain quote with no model envelope.
    expect(first.task.description).toBe(
      'From Slack, #q1-launch:\n\n> [channel] Confirm vendor booth manifest\n> Check freight cutoff date.',
    );
    expect(first.attachment.kind).toBe('slack_thread');
    // The resource row reads as the message that was saved, without Slack's control tokens.
    expect(first.attachment.title).toContain('Confirm vendor booth manifest');
    expect(first.attachment.title).not.toContain('<!');
    expect(first.attachment.externalId).toBe('T123:C456:1700000000.000100');
    expect(first.captureMetadata.shouldBroadcast).toBe(true);
    expect(store.dailyPlanItems).toHaveLength(1);
    expect(store.sourcePersonRefs[0]?.['sourceDisplayName']).toBe('Priya Patel');
    expect(store.sourcePersonRefs[0]?.['actorId']).toBeNull();

    const retry = await submitQuickCaptureModal({
      submission,
      actorId: 'act_priya',
      userId: 'user_1',
      todayDate: '2026-12-29',
      database,
    });
    expect(retry.deduplicated).toBe(true);
    expect(retry.task.id).toBe(first.task.id);
    expect(retry.attachment.id).toBe(first.attachment.id);
    expect(store.tasks).toHaveLength(1);
    expect(store.attachments).toHaveLength(1);
    expect(store.dailyPlanItems).toHaveLength(1);
  });

  it('rejects empty title and suppresses broadcast when disabled', () => {
    const modal = buildQuickCaptureModalView(
      makeModalInput({
        broadcastSlot: {
          channelName: 'q1-launch',
          preselected: true,
          disabled: true,
          reason: 'Unchecked: personal workspace',
        },
      }),
    );
    const ids = QUICK_CAPTURE_ACTION_IDS;
    expect(() =>
      parseQuickCaptureSubmission({
        private_metadata: modal.private_metadata,
        state: { values: { [ids.titleBlock]: { [ids.titleAction]: { value: '   ' } } } },
      }),
    ).toThrow(ValidationError);

    const parsed = parseQuickCaptureSubmission({
      private_metadata: modal.private_metadata,
      state: {
        values: {
          [ids.titleBlock]: { [ids.titleAction]: { value: 'Follow up' } },
          [ids.broadcastBlock]: {
            [ids.broadcastAction]: { selected_options: [{ value: 'yes' }] },
          },
        },
      },
    });
    expect(parsed.broadcastCard).toBe(false);
  });
});

describe('slack_thread read, reply, and unlink', () => {
  it('fetches live thread replies and marks them untrusted', async () => {
    const slackClient = new MockSlackClient({
      threadReplies: {
        'C456:1700000000.000100': [
          { ts: '1700000000.000100', user: 'U_PRIYA', text: 'Confirm vendor booth manifest' },
          {
            ts: '1700000200.000300',
            threadTs: '1700000000.000100',
            user: 'U_SAM',
            text: '<!here> Sent the invoice.',
          },
        ],
      },
    });
    const out = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      slackClient,
      database: createFakeDb(seedThreadStore(false)),
    });
    expect(out.canReply).toBe(true);
    expect(out.messages).toHaveLength(2);
    expect(out.messages[1]?.text).toBe('[here] Sent the invoice.');
    expect(out.messages[1]?.wrappedText).toContain('docket:external');
  });

  it('rejects replies on Slack Connect channels and when lacking posting authority', async () => {
    const slackClient = new MockSlackClient();
    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Checking in',
        slackClient,
        database: createFakeDb(seedThreadStore(true)),
      }),
    ).rejects.toBeInstanceOf(CapabilityError);

    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Checking in',
        slackClient,
        hasPostingAuthority: false,
        database: createFakeDb(seedThreadStore(false)),
      }),
    ).rejects.toBeInstanceOf(CapabilityError);
  });

  it('posts a reply and hides raw Slack API errors behind application-owned copy', async () => {
    const store = seedThreadStore(false);
    const slackClient = new MockSlackClient();
    const res = await replyToSlackThreadAttachment({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      text: 'Updated the manifest.',
      slackClient,
      database: createFakeDb(store),
    });
    expect(res.ok).toBe(true);
    expect(slackClient.calls[0]?.method).toBe('chat.postMessage');

    const failingClient = new MockSlackClient();
    failingClient.chatPostMessage = vi
      .fn()
      .mockRejectedValue(new SlackApiError('chat.postMessage', 'channel_not_found', 200));
    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Try again',
        slackClient: failingClient,
        database: createFakeDb(store),
      }),
    ).rejects.toThrow('Your reply could not be posted to Slack. Try again shortly.');
  });

  it('non-destructively unlinks the attachment while keeping the task intact', async () => {
    const store = seedThreadStore(false);
    const result = await unlinkSlackThreadAttachment({
      orgId: 'org_1',
      actorId: 'act_priya',
      attachmentId: 'att_1',
      database: createFakeDb(store),
    });
    expect(result.unlinked).toBe(true);
    expect(store.tasks).toHaveLength(1);
    expect(store.attachments).toHaveLength(1);
    expect(store.attachments[0]?.['archivedAt']).toBeInstanceOf(Date);
  });
});
