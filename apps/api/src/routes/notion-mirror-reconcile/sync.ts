/**
 * `@docket/api` — leased sync execution and workspace sweep for the Notion mirror reconciler.
 */
import { resolveProductCapability } from '@docket/billing/application/entitlement';
import { ConnectorConfig } from '@docket/connections/integration-contract';
import { MIRROR_PROJECTION_ORDER } from '@docket/connections/notion/mirror-schema';
import type { MirrorReferences } from '@docket/connections/notion/mirror-values';
import { db, integration, notionMirrorState, syncRun } from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';

import { buildNotionMirror } from '../../container';
import { syncExternalActors } from '../integration-identity';
import type { IntegrationRow } from '../integration-provider';
import { runLeasedSync, type RunSyncOptions, type SyncRunRow } from '../integration-sync';
import type { MirrorDatabaseRow } from '../notion-mirror-design';
import {
  applyNotionMirrorGeneration,
  captureNotionMirrorGeneration,
  failNotionMirrorGeneration,
  wakeNotionMirror,
} from '../notion-mirror-wake';
import { WRITE_BUDGET, type MirrorContext, type NotionMirrorSweepResult } from './contracts';
import { projectEntity } from './project';
import { provisionMirror } from './provision';
import { pullBackEntity } from './pull';
import {
  loadEnabledDesigns,
  loadReferences,
  recoverCreationIntents,
  withProjectedPages,
} from './state';

type MirrorStateRow = typeof notionMirrorState.$inferSelect;

interface MirrorSyncPassState {
  complete: boolean;
}

interface MirrorSyncPassInput {
  readonly row: IntegrationRow;
  readonly opts: RunSyncOptions;
  readonly token: string;
  readonly now: Date;
  readonly passState: MirrorSyncPassState;
}

interface MirrorPassesOutcome {
  readonly processed: number;
  readonly total: number;
  readonly complete: boolean;
}

interface SweepDemandMaps {
  readonly demandByIntegration: Map<string, MirrorStateRow>;
  readonly lastMirrorAttempt: Map<string, Date>;
}

/** Sync Notion workspace members into `external_actor` before provisioning or projecting. */
async function syncWorkspaceRoster(ctx: MirrorContext): Promise<void> {
  const workspacePeople = await ctx.mirror.listWorkspaceUsers();
  await syncExternalActors(
    ctx.orgId,
    ctx.integrationId,
    workspacePeople.map((person) => ({
      externalId: person.externalId,
      displayName: person.name,
      ...(person.email !== undefined ? { email: person.email } : {}),
      ...(person.avatarUrl !== undefined ? { avatarUrl: person.avatarUrl } : {}),
      active: true,
    })),
  );
}

/** Run the pull-back and project passes across all enabled designs within the shared budget. */
async function runPullAndProjectPasses(
  ctx: MirrorContext,
  designs: readonly MirrorDatabaseRow[],
): Promise<MirrorPassesOutcome> {
  let budget = WRITE_BUDGET;
  let processed = 0;
  let complete = true;

  // Only the entities actually being projected get an entry so disabled targets resolve as permanent.
  let refs: MirrorReferences = await loadReferences(
    ctx,
    designs.map((design) => design.entityType),
  );

  for (const design of designs) {
    if (budget <= 0) {
      complete = false;
      break;
    }
    const pulled = await pullBackEntity(ctx, design, budget, refs);
    budget -= pulled.written;
    processed += pulled.written;
    if (!pulled.complete) complete = false;
    if (pulled.pageByEntityId !== undefined) {
      refs = withProjectedPages(refs, design.entityType, pulled.pageByEntityId, false);
    }
  }

  for (const design of designs) {
    if (budget <= 0) {
      complete = false;
      break;
    }
    const pushed = await projectEntity(ctx, design, budget, refs);
    budget -= pushed.written;
    processed += pushed.written;
    if (!pushed.complete) complete = false;
    if (pushed.pageByEntityId !== undefined) {
      refs = withProjectedPages(
        refs,
        design.entityType,
        pushed.pageByEntityId,
        pushed.wroteEveryRow ?? pushed.complete,
      );
    }
  }

  const total = designs.reduce((sum, design) => sum + design.rowCount, 0);
  return { processed, total, complete };
}

/** Execute one leased Notion mirror pass from roster sync through projection. */
async function executeMirrorSyncPass(input: MirrorSyncPassInput): Promise<{
  processed: number;
  total: number;
  stampFullSync: boolean;
}> {
  const { row, opts, token, now, passState } = input;
  const config = ConnectorConfig.safeParse(row.config).data ?? {};
  const parentPageId = config.notionMirror?.containerPageId;
  if (parentPageId === undefined) {
    throw new Error('Pick a Notion page for Docket to build its databases under.');
  }

  const ctx: MirrorContext = {
    orgId: row.organizationId,
    integrationId: row.id,
    integrationRow: row,
    actorId: opts.actorId,
    mirror: buildNotionMirror(token === 'mock' ? undefined : token, {
      integrationId: row.id,
    }),
    now,
  };

  await syncWorkspaceRoster(ctx);

  const provisioned = await provisionMirror(ctx, parentPageId);
  if (provisioned > 0) {
    return { processed: 0, total: 0, stampFullSync: false };
  }

  const found = await loadEnabledDesigns(ctx.orgId, ctx.integrationId);
  const designs = [...found].sort(
    (a, b) =>
      MIRROR_PROJECTION_ORDER.indexOf(a.entityType) - MIRROR_PROJECTION_ORDER.indexOf(b.entityType),
  );

  await recoverCreationIntents(ctx, designs);

  const outcome = await runPullAndProjectPasses(ctx, designs);
  passState.complete = outcome.complete;
  return {
    processed: outcome.processed,
    total: outcome.total,
    stampFullSync: outcome.complete,
  };
}

/**
 * Run one full Notion-mirror pass under the shared sync lease.
 *
 * @remarks
 * Ordered provision → pull back → project so remote edits are reconciled before projection writes.
 * A pass that exhausts the shared write budget reports `stampFullSync: false` and resumes next sweep.
 *
 * @param row - The Notion integration.
 * @param opts - Trigger and acting actor, as the spine requires.
 * @returns the recorded sync run, or null when another run holds the lease.
 */
export async function runNotionMirrorSync(
  row: IntegrationRow,
  opts: RunSyncOptions,
): Promise<SyncRunRow | null> {
  const access = await resolveProductCapability(db, row.organizationId, 'integrations');
  if (access.kind !== 'entitled') return null;
  const captured = await captureNotionMirrorGeneration({
    integrationId: row.id,
    organizationId: row.organizationId,
  });
  const passState = { complete: false };
  const run = await runLeasedSync(row, { ...opts, purpose: 'notion_mirror' }, ({ token, now }) =>
    executeMirrorSyncPass({ row, opts, token, now, passState }),
  );

  if (run === null) return null;
  if (run.status === 'failed') {
    await failNotionMirrorGeneration({
      integrationId: row.id,
      kind: run.errorKind ?? 'unknown',
      error: run.error ?? 'Notion mirror failed',
    });
  } else if (passState.complete) {
    await applyNotionMirrorGeneration({
      integrationId: row.id,
      generation: captured.desiredGeneration,
    });
  }
  return run;
}

/** Load pending mirror state and latest sync attempt timestamps for candidate integrations. */
async function loadSweepDemand(ids: readonly string[]): Promise<SweepDemandMaps> {
  const demandByIntegration = new Map<string, MirrorStateRow>();
  const lastMirrorAttempt = new Map<string, Date>();
  if (ids.length === 0) {
    return { demandByIntegration, lastMirrorAttempt };
  }
  const [states, attempts] = await Promise.all([
    db.select().from(notionMirrorState).where(inArray(notionMirrorState.integrationId, ids)),
    db
      .select({ integrationId: syncRun.integrationId, startedAt: syncRun.startedAt })
      .from(syncRun)
      .where(and(eq(syncRun.purpose, 'notion_mirror'), inArray(syncRun.integrationId, ids))),
  ]);
  for (const state of states) demandByIntegration.set(state.integrationId, state);
  for (const attempt of attempts) {
    const seen = lastMirrorAttempt.get(attempt.integrationId);
    if (seen === undefined || attempt.startedAt > seen) {
      lastMirrorAttempt.set(attempt.integrationId, attempt.startedAt);
    }
  }
  return { demandByIntegration, lastMirrorAttempt };
}

/** Decide whether an integration has pending demand or an elapsed cadence, waking it if needed. */
async function isIntegrationDueForSweep(
  row: IntegrationRow,
  state: MirrorStateRow | undefined,
  lastAttempt: Date | undefined,
  now: Date,
): Promise<boolean> {
  const pending = state !== undefined && state.desiredGeneration > state.appliedGeneration;
  if (pending) {
    return state.nextAttemptAt === null || state.nextAttemptAt <= now;
  }
  const cadenceMs = (row.syncCadenceMinutes ?? 0) * 60_000;
  if (cadenceMs <= 0) return false;
  if (lastAttempt !== undefined && now.getTime() - lastAttempt.getTime() < cadenceMs) {
    return false;
  }
  await wakeNotionMirror({
    integrationId: row.id,
    organizationId: row.organizationId,
    now,
  });
  return true;
}

/** Return the owning actor id when the mirror configuration is runnable, or null if stalled. */
function resolveRunnableActor(row: IntegrationRow): string | null {
  const config = ConnectorConfig.safeParse(row.config).data ?? {};
  if (config.notionMirror?.containerPageId === undefined) return null;
  return row.createdBy;
}

/**
 * Run the Notion mirror for every workspace that has configured one.
 *
 * @remarks
 * A separate sweep from `sweepConnectorSync` because `runNotionMirrorSync` depends on the sync
 * spine. Integrations missing a container page or owning actor are counted as `stalled`.
 *
 * @param now - The sweep's clock.
 * @returns how many integrations were eligible, ran, failed, and are stuck.
 */
export async function sweepNotionMirror(now: Date): Promise<NotionMirrorSweepResult> {
  const rows = await db
    .select()
    .from(integration)
    .where(
      and(eq(integration.provider, 'notion'), inArray(integration.status, ['connected', 'error'])),
    );

  const { demandByIntegration, lastMirrorAttempt } = await loadSweepDemand(
    rows.map((row) => row.id),
  );

  let eligible = 0;
  let ran = 0;
  let failed = 0;
  let stalled = 0;

  for (const row of rows) {
    const due = await isIntegrationDueForSweep(
      row,
      demandByIntegration.get(row.id),
      lastMirrorAttempt.get(row.id),
      now,
    );
    if (!due) continue;

    const actorId = resolveRunnableActor(row);
    if (actorId === null) {
      stalled += 1;
      continue;
    }

    eligible += 1;
    const run = await runNotionMirrorSync(row, { actorId, trigger: 'scheduled' });
    if (run === null) continue;
    if (run.status === 'failed') failed += 1;
    else ran += 1;
  }

  return { eligible, ran, failed, stalled };
}
