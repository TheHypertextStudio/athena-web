/**
 * `@docket/api` — shared fixtures and helpers for `slack-security-acceptance.test.ts`.
 */
import { createHmac } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { AnchorCardBroadcastInput } from '../../src/services/slack/broadcast-policy';
import {
  clearDocketPro,
  grantDocketPro,
  one,
  seedBaseOrg,
  seedUserWithHub,
} from '../support/routes-harness';

/** Canonical web origin used across Slack unfurl and Anchor Card security tests. */
export const SECURITY_WEB_ORIGIN = 'https://docket.security.test';

/** Deterministic auth secret for HMAC control-token verification tests. */
export const SECURITY_AUTH_SECRET = 'slack-security-acceptance-secret-0123456789';

/** Options for {@link seedOrgWithSlackTask}. */
export interface SeedOrgWithSlackTaskOptions {
  readonly slackTeamId: string;
  readonly slackUserId?: string;
  readonly isPersonal?: boolean;
  readonly visibility?: 'public' | 'private';
  readonly title: string;
  readonly appActorId?: string;
  readonly status?: 'connected' | 'error';
  readonly planProduct?: 'docket_pro';
}

/** Seeded organization, actor, user, task, and Slack integration identifiers. */
export interface SeededTaskFixture {
  readonly orgId: string;
  readonly teamId: string;
  readonly actorId: string;
  readonly userId: string;
  readonly taskId: string;
  readonly integrationId: string;
}

/** Seed one organization, user/hub, task, and Slack integration for security acceptance tests. */
export async function seedOrgWithSlackTask(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  options: SeedOrgWithSlackTaskOptions,
): Promise<SeededTaskFixture> {
  const { orgId, teamId, humanActorId } = await seedBaseOrg(db, schema);
  if (options.isPersonal) {
    await db
      .update(schema.organization)
      .set({ isPersonal: true })
      .where(eq(schema.organization.id, orgId));
  }
  const userId = await seedUserWithHub(db, schema, `qa-${options.slackTeamId}`);
  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, humanActorId));
  if (options.planProduct) {
    await grantDocketPro(db, schema, orgId);
  } else {
    await clearDocketPro(db, schema, orgId);
  }
  const [statusRow] = await db
    .select({ id: schema.workStatus.id, key: schema.workStatus.key })
    .from(schema.workStatus)
    .where(
      and(eq(schema.workStatus.organizationId, orgId), eq(schema.workStatus.entityType, 'task')),
    )
    .limit(1);
  const status = assertDefined(statusRow);
  const taskRow = one(
    await db
      .insert(schema.task)
      .values({
        organizationId: orgId,
        teamId,
        title: options.title,
        statusId: status.id,
        state: status.key,
        visibility: options.visibility ?? 'public',
        createdBy: humanActorId,
      })
      .returning({ id: schema.task.id }),
  );
  const intgRow = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: options.status ?? 'connected',
        externalAccountId: options.slackUserId ?? `U_${options.slackTeamId}`,
        connection: {
          externalWorkspaceId: options.slackTeamId,
          externalWorkspaceName: `Workspace ${options.slackTeamId}`,
          ...(options.appActorId ? { appActorId: options.appActorId } : {}),
        },
        createdBy: humanActorId,
      })
      .returning({ id: schema.integration.id }),
  );
  return {
    orgId,
    teamId,
    actorId: humanActorId,
    userId,
    taskId: taskRow.id,
    integrationId: intgRow.id,
  };
}

/** Sign a raw Slack webhook body with `v0=` HMAC-SHA256 headers. */
export function signSlackWebhook(rawBody: string, secret: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`, 'utf8').digest('hex')}`;
  return {
    'content-type': 'application/json',
    'x-slack-signature': sig,
    'x-slack-request-timestamp': ts,
  };
}

/** Baseline contextual Anchor Card broadcast policy input with optional overrides. */
export function baseBroadcastInput(
  overrides: Partial<AnchorCardBroadcastInput> = {},
): AnchorCardBroadcastInput {
  const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
  return {
    isPersonalWorkspace: false,
    visibility: 'public',
    destinationOrganizationId: 'org_shared',
    channelLinkedOrganizationId: 'org_shared',
    channelBroadcastMode: 'contextual',
    channelIsBoundToDestination: true,
    isThreadReply: false,
    messageTimestampMs: nowMs - 60_000,
    nowMs,
    newerChannelMessageCount: 0,
    recentBroadcastCount: 0,
    capturerActorId: 'act_1',
    assigneeActorId: 'act_2',
    priority: 'high',
    ...overrides,
  };
}
