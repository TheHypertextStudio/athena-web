/**
 * `@docket/api` — DB-backed tests for live Slack presence snapshots and pause/resume sync.
 */
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { env } from '../../../src/env';
import { sealCredential } from '../../../src/lib/credentials';
import { setSlackPresencePaused } from '../../../src/services/slack/presence';
import { loadSlackPresenceSnapshot } from '../../../src/services/slack/presence-settings';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

interface SeedSnapshotOptions {
  readonly status?: 'connected' | 'error';
  readonly workspaceName?: string;
  readonly skipAccount?: boolean;
  readonly activeSource?: string | null;
  readonly activeStatusText?: string | null;
  readonly activeStatusEmoji?: string | null;
  readonly statusExpiration?: number | null;
  readonly dndActive?: boolean;
}

const mutableEnv = env as { CREDENTIALS_ENCRYPTION_KEY?: string | undefined };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let originalKey: string | undefined;
let seedCounter = 0;

async function seedSnapshotUser(options: SeedSnapshotOptions = {}): Promise<string> {
  seedCounter += 1;
  const teamId = `T_SNAP_${seedCounter}`;
  const slackUserId = `U_${teamId}`;
  const { orgId, humanActorId } = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, `snap-${teamId}`);
  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, humanActorId));
  const connection = options.workspaceName
    ? { externalWorkspaceId: teamId, account: options.workspaceName }
    : { externalWorkspaceId: teamId };
  const intgRow = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: options.status ?? 'connected',
        externalAccountId: slackUserId,
        connection,
        config: {},
        createdBy: humanActorId,
      })
      .returning({ id: schema.integration.id }),
  );
  if (!options.skipAccount) {
    await db.insert(schema.account).values({
      userId,
      providerId: 'slack',
      accountId: slackUserId,
      accessToken: sealCredential('mock'),
    });
  }
  await db.insert(schema.slackPresenceState).values({
    organizationId: orgId,
    userId,
    integrationId: intgRow.id,
    teamId,
    slackUserId,
    privacyLevel: 'project',
    orgCeiling: 'task',
    allowPersonalTitles: false,
    activeSource: options.activeSource ?? null,
    activeStatusText: options.activeStatusText ?? null,
    activeStatusEmoji: options.activeStatusEmoji ?? null,
    statusExpiration: options.statusExpiration ?? null,
    dndActive: options.dndActive ?? false,
  });
  return userId;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

beforeEach(() => {
  originalKey = mutableEnv.CREDENTIALS_ENCRYPTION_KEY;
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
});

afterEach(() => {
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = originalKey;
});

describe('loadSlackPresenceSnapshot & setSlackPresencePaused', () => {
  it('reports active presence when unexpired or null expiration, inactive when expired or errored', async () => {
    const nowMs = Date.now();
    const futureExp = Math.floor(nowMs / 1000) + 1200;
    const pastExp = Math.floor(nowMs / 1000) - 60;

    const activeUserId = await seedSnapshotUser({
      workspaceName: 'ActiveWS',
      activeSource: 'focus',
      activeStatusText: 'Focusing · Spec',
      activeStatusEmoji: ':dart:',
      statusExpiration: futureExp,
      dndActive: true,
    });
    expect(await loadSlackPresenceSnapshot(activeUserId, nowMs, db)).toMatchObject({
      connected: true,
      paused: false,
      active: true,
      workspaceName: 'ActiveWS',
      activeSource: 'focus',
      statusText: 'Focusing · Spec',
      statusEmoji: ':dart:',
      statusExpiration: futureExp,
      dndActive: true,
    });

    const indefiniteUserId = await seedSnapshotUser({
      activeSource: 'work_schedule:place',
      activeStatusText: 'Working from Studio',
      activeStatusEmoji: ':round_pushpin:',
      statusExpiration: null,
      dndActive: false,
    });
    const indefiniteSnap = await loadSlackPresenceSnapshot(indefiniteUserId, nowMs, db);
    expect(indefiniteSnap.active).toBe(true);
    expect(indefiniteSnap.activeSource).toBe('work_schedule:place');

    const expiredUserId = await seedSnapshotUser({
      activeSource: 'focus',
      activeStatusText: 'Old',
      statusExpiration: pastExp,
    });
    const expiredSnap = await loadSlackPresenceSnapshot(expiredUserId, nowMs, db);
    expect(expiredSnap.connected).toBe(true);
    expect(expiredSnap.active).toBe(false);
    expect(expiredSnap.activeSource).toBeNull();
    expect(expiredSnap.dndActive).toBe(false);

    const erroredUserId = await seedSnapshotUser({
      status: 'error',
      activeSource: 'focus',
      statusExpiration: futureExp,
    });
    const erroredSnap = await loadSlackPresenceSnapshot(erroredUserId, nowMs, db);
    expect(erroredSnap.connected).toBe(false);
    expect(erroredSnap.active).toBe(false);

    const defaultNowSnap = await loadSlackPresenceSnapshot(activeUserId, undefined, db);
    expect(defaultNowSnap.active).toBe(true);
  });

  it('pauses active presence by clearing status, skips clearing without client, and resumes', async () => {
    const activeUserId = await seedSnapshotUser({
      activeSource: 'focus',
      activeStatusText: 'Focusing · Launch',
      activeStatusEmoji: ':dart:',
      statusExpiration: Math.floor(Date.now() / 1000) + 1800,
      dndActive: true,
    });

    const paused = await setSlackPresencePaused(activeUserId, true, db);
    expect(paused.paused).toBe(true);
    expect(paused.active).toBe(false);

    const [clearedRow] = await db
      .select()
      .from(schema.slackPresenceState)
      .where(eq(schema.slackPresenceState.userId, activeUserId))
      .limit(1);
    expect(clearedRow?.activeSource).toBeNull();
    expect(clearedRow?.dndActive).toBe(false);

    const resumed = await setSlackPresencePaused(activeUserId, false, db);
    expect(resumed.paused).toBe(false);

    const tokenlessUserId = await seedSnapshotUser({
      skipAccount: true,
      activeSource: 'focus',
      activeStatusText: 'Keep row when no client',
      statusExpiration: Math.floor(Date.now() / 1000) + 1800,
    });
    const tokenlessPaused = await setSlackPresencePaused(tokenlessUserId, true, db);
    expect(tokenlessPaused.paused).toBe(true);
    expect(tokenlessPaused.connected).toBe(false);
  });
});
