/**
 * `@docket/api` — shared fixtures for DB-backed Slack router branch tests.
 */
import { eq } from 'drizzle-orm';

import type * as DbModule from '@docket/db';
import { sealCredential } from '../../../src/lib/credentials';
import type { SlackCaller } from '../../../src/services/slack/app-home';
import {
  QUICK_CAPTURE_ACTION_IDS,
  QUICK_CAPTURE_CALLBACK_ID,
  type QuickCaptureSubmission,
} from '../../../src/services/slack/capture';
import {
  one,
  seedBaseOrg,
  seedUserWithHub,
  type StatusIdLookup,
} from '../../support/routes-harness';

/** Optional workspace overrides for {@link seedSlackWorkspace}. */
export interface SeedSlackWorkspaceOptions {
  readonly botToken?: string | null;
  readonly config?: Record<string, unknown>;
  readonly bindChannelId?: string;
}

/** Seeded organization, Slack integration, and caller identity for router branch tests. */
export interface SeededSlackWorkspace {
  readonly orgId: string;
  readonly teamId: string;
  readonly statusId: StatusIdLookup;
  readonly actorId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly slackTeamId: string;
  readonly slackUserId: string;
  readonly caller: SlackCaller;
}

/** Narrow mutable shape used when toggling env flags in router branch tests. */
export interface MutableEnv {
  CREDENTIALS_ENCRYPTION_KEY?: string | undefined;
  APP_MODE: string;
}

let seedCounter = 0;

/** Return a unique test identifier with the given prefix. */
export function nextRouterTestId(prefix: string): string {
  seedCounter += 1;
  return `${prefix}${seedCounter}_${Date.now().toString(36)}`;
}

/** Seed an organization, linked user, Slack integration, bot account, and optional channel binding. */
export async function seedSlackWorkspace(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  options: SeedSlackWorkspaceOptions = {},
): Promise<SeededSlackWorkspace> {
  const base = await seedBaseOrg(db, schema);
  const slackTeamId = nextRouterTestId('T_RB_');
  const slackUserId = `U_${slackTeamId}`;
  const userId = await seedUserWithHub(db, schema, `rb-${slackTeamId}`);
  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, base.humanActorId));

  const intg = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        externalAccountId: slackUserId,
        connection: { externalWorkspaceId: slackTeamId, account: 'Router Branch WS' },
        config: options.config ?? {},
        createdBy: base.humanActorId,
      })
      .returning({ id: schema.integration.id }),
  );

  await db.insert(schema.account).values({
    userId,
    providerId: 'slack',
    accountId: slackUserId,
    accessToken: sealCredential('mock'),
  });

  if (options.botToken !== null) {
    await db.insert(schema.account).values({
      userId,
      providerId: 'slack',
      accountId: `bot:${slackTeamId}`,
      accessToken: sealCredential(options.botToken ?? 'mock-bot'),
    });
  }

  if (options.bindChannelId) {
    await db.insert(schema.slackChannelBinding).values({
      organizationId: base.orgId,
      integrationId: intg.id,
      teamId: slackTeamId,
      channelId: options.bindChannelId,
      channelName: 'bound-chan',
      targetKind: 'team',
      targetId: base.teamId,
    });
  }

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    statusId: base.statusId,
    actorId: base.humanActorId,
    userId,
    integrationId: intg.id,
    slackTeamId,
    slackUserId,
    caller: {
      userId,
      organizationId: base.orgId,
      actorId: base.humanActorId,
      integrationId: intg.id,
      teamId: slackTeamId,
      slackUserId,
    },
  };
}

/** Build a valid Quick Capture modal submission view payload for the seeded workspace. */
export function makeQuickCaptureView(ws: SeededSlackWorkspace): Record<string, unknown> {
  const nowSec = Math.floor(Date.now() / 1000) - 30;
  const ts = `${nowSec}.000100`;
  const metadata = {
    integrationId: ws.integrationId,
    organizationId: ws.orgId,
    teamId: ws.slackTeamId,
    channelId: 'C_QC',
    channelName: 'general',
    sourceMessageTs: ts,
    threadTs: ts,
    permalink: null,
    authorSlackUserId: ws.slackUserId,
    authorDisplayName: 'Tester',
    sourceMessageText: 'Follow up',
    replyCount: 0,
    isSlackConnect: false,
    broadcastDisabled: false,
    broadcastReason: 'Checked',
    idempotencyKey: nextRouterTestId('qc_key_'),
  };
  return {
    callback_id: QUICK_CAPTURE_CALLBACK_ID,
    private_metadata: JSON.stringify(metadata),
    state: {
      values: {
        [QUICK_CAPTURE_ACTION_IDS.titleBlock]: {
          [QUICK_CAPTURE_ACTION_IDS.titleAction]: { value: 'Captured from router default' },
        },
        [QUICK_CAPTURE_ACTION_IDS.workspaceBlock]: {
          [QUICK_CAPTURE_ACTION_IDS.workspaceAction]: { selected_option: { value: ws.orgId } },
        },
        [QUICK_CAPTURE_ACTION_IDS.teamBlock]: {
          [QUICK_CAPTURE_ACTION_IDS.teamAction]: { selected_option: { value: ws.teamId } },
        },
        [QUICK_CAPTURE_ACTION_IDS.priorityBlock]: {
          [QUICK_CAPTURE_ACTION_IDS.priorityAction]: { selected_option: { value: 'medium' } },
        },
        [QUICK_CAPTURE_ACTION_IDS.broadcastBlock]: {
          [QUICK_CAPTURE_ACTION_IDS.broadcastAction]: {
            selected_options: [{ value: 'broadcast' }],
          },
        },
      },
    },
  };
}

/** Build a parsed Quick Capture submission payload targeting an anchor-card channel. */
export function makeSubmissionForTask(ws: SeededSlackWorkspace): QuickCaptureSubmission {
  const nowSec = Math.floor(Date.now() / 1000) - 30;
  const ts = `${nowSec}.000200`;
  return {
    title: 'Anchor task',
    workspaceId: ws.orgId,
    priority: 'high',
    addToToday: false,
    broadcastCard: true,
    metadata: {
      integrationId: ws.integrationId,
      organizationId: ws.orgId,
      teamId: ws.slackTeamId,
      channelId: 'C_ANCHOR',
      channelName: 'anchor',
      sourceMessageTs: ts,
      threadTs: ts,
      permalink: null,
      authorSlackUserId: null,
      authorDisplayName: null,
      sourceMessageText: 'Anchor task',
      replyCount: 0,
      isSlackConnect: false,
      broadcastDisabled: false,
      broadcastReason: 'Checked',
      idempotencyKey: nextRouterTestId('anch_key_'),
    },
  };
}
