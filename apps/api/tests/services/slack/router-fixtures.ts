/**
 * `@docket/api` — shared mock fixtures for unit tests of the unified Slack router.
 */
import { MockSlackClient } from '@docket/integrations';
import { vi } from 'vitest';

import type { AnchorCardSnapshot } from '../../../src/services/slack/anchor-cards';
import type { SlackCaller } from '../../../src/services/slack/app-home';
import type {
  QuickCaptureSubmission,
  SubmitQuickCaptureModalResult,
} from '../../../src/services/slack/capture';
import type { QuickCaptureOrgContext, SlackRouterDeps } from '../../../src/services/slack/router';

/** Default linked Slack caller used across unit router tests. */
export const CALLER: SlackCaller = {
  userId: 'user_1',
  organizationId: 'org_1',
  actorId: 'actor_1',
  integrationId: 'intg_1',
  teamId: 'T-TEST',
  slackUserId: 'U-TEST',
};

/** Default Quick Capture org context used across unit router tests. */
export const ORG_CTX: QuickCaptureOrgContext = {
  organizationName: 'Acme',
  isPersonalWorkspace: false,
  teams: [{ id: 'team_1', label: 'Core' }],
  channelBinding: {
    targetKind: 'project',
    targetId: 'proj_1',
    channelName: 'launch',
    broadcastMode: 'contextual',
  },
  recentBroadcastCount: 0,
};

/** Sample Live Anchor Card snapshot returned by stubbed loaders. */
export const SAMPLE_SNAPSHOT: AnchorCardSnapshot = {
  taskId: 'task_1',
  taskKey: 'COR-000001',
  title: 'Ship launch checklist',
  stateLabel: 'Todo',
  stateCategory: 'unstarted',
  assigneeName: null,
  targetDateLabel: null,
  openUrl: 'https://docket.test/orgs/org_1/tasks/task_1',
};

/** Sample Quick Capture submission returned by stubbed parsers. */
export const SAMPLE_SUBMISSION: QuickCaptureSubmission = {
  title: 'Ship launch checklist',
  workspaceId: 'org_1',
  priority: 'high',
  addToToday: false,
  broadcastCard: true,
  metadata: {
    integrationId: 'intg_1',
    organizationId: 'org_1',
    teamId: 'T-TEST',
    channelId: 'C-LAUNCH',
    channelName: 'launch',
    sourceMessageTs: '1700000000.000100',
    threadTs: '1700000000.000100',
    permalink: null,
    authorSlackUserId: null,
    authorDisplayName: null,
    sourceMessageText: 'Ship launch checklist',
    replyCount: 0,
    isSlackConnect: false,
    broadcastDisabled: false,
    broadcastReason: 'Checked',
    idempotencyKey: 'k1',
  },
};

/** Sample Quick Capture submission result returned by stubbed submit handlers. */
export const SAMPLE_SUBMIT_RESULT: SubmitQuickCaptureModalResult = {
  deduplicated: false,
  task: {
    id: 'task_1',
    organizationId: 'org_1',
    assigneeId: null,
  } as SubmitQuickCaptureModalResult['task'],
  attachment: { id: 'att_1' } as SubmitQuickCaptureModalResult['attachment'],
  addedToToday: false,
  sourcePersonId: null,
  captureMetadata: {
    integrationId: 'intg_1',
    organizationId: 'org_1',
    teamId: 'T-TEST',
    channelId: 'C-LAUNCH',
    channelName: 'launch',
    sourceMessageTs: '1700000000.000100',
    threadTs: '1700000000.000100',
    permalink: null,
    authorSlackUserId: null,
    authorDisplayName: null,
    shouldBroadcast: true,
    broadcastDisabled: false,
    broadcastReason: 'Checked: fresh request in bound channel',
    idempotencyKey: 'k1',
  },
};

/** Build isolated mock dependencies and spies for router unit tests. */
export function makeRouterDeps() {
  const slackClient = new MockSlackClient();
  const spies = {
    handleAppHomeAction: vi.fn(async () => ({ ok: true, message: 'home action ok' })),
    handleAppHomeModalSubmit: vi.fn(async () => ({ ok: true, message: 'home modal ok' })),
    openQuickCapture: vi.fn(async () => ({ opened: true, viewId: 'V1' })),
    submitQuickCapture: vi.fn(
      async (): Promise<SubmitQuickCaptureModalResult> => SAMPLE_SUBMIT_RESULT,
    ),
    parseQuickCapture: vi.fn((): QuickCaptureSubmission => SAMPLE_SUBMISSION),
    postAnchorCard: vi.fn(async () => ({ id: 'card_1' })),
    loadAnchorSnapshot: vi.fn(async () => SAMPLE_SNAPSHOT),
    handleAnchorCardAction: vi.fn(async () => ({
      ok: true as const,
      action: 'assign_to_me' as const,
      taskId: 'task_1',
      organizationId: 'org_1',
      message: 'Assigned task to you.',
    })),
    handleUnfurlAction: vi.fn(async () => ({
      ok: true,
      action: 'assign_to_me' as const,
      message: 'Assigned this task to you.',
    })),
    publishAppHome: vi.fn(async () => ({ ok: true })),
    handleLinkShared: vi.fn(async () => ({
      publicUrls: ['https://docket.test/orgs/org_1/tasks/t1'],
      privateUrls: [],
      ignoredUrls: [],
    })),
    handleCommand: vi.fn(async () => ({ responseType: 'ephemeral' as const, text: 'cmd ok' })),
  };
  const deps: SlackRouterDeps = {
    resolveCaller: async () => CALLER,
    resolveBotClient: async () => slackClient,
    loadCaptureOrgContext: async () => ORG_CTX,
    loadEmojiConfig: async () => ({ orgEmojis: ['docket_task'] }),
    ...spies,
  };
  return { deps, spies, slackClient };
}
