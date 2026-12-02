/**
 * `@docket/api` — pull-back orchestration and row adoption for the Notion mirror reconciler.
 */
import type { MirrorChange } from '@docket/connections/notion/mirror-port';
import { MIRROR_ENTITY_SPECS, orderedColumns } from '@docket/connections/notion/mirror-schema';
import type { MirrorReferences } from '@docket/connections/notion/mirror-values';
import { db, notionMirrorDatabase, notionMirrorRow } from '@docket/db';
import { eq } from 'drizzle-orm';

import { pulledBodyStateColumns, readPulledRow, recordSyncState } from '../notion-mirror-body';
import type { MirrorDatabaseRow } from '../notion-mirror-design';
import type { MirrorEntityRecord } from '../notion-mirror-entities';
import { type MirrorAction, planMirrorRow } from '../notion-mirror-plan';
import {
  adoptSourceEntity,
  applySourceEntityValues,
  sourceEntityRevision,
} from '../notion-mirror-pull';
import {
  EMPTY_PASS,
  type LoadedMirrorRow,
  type MirrorContext,
  type MirrorPassResult,
  type PullPass,
} from './contracts';
import {
  maybeRecordTaskConflict,
  mergeAndPushPulledRow,
  type PlannedChangeInput,
  type PullRowContext,
  readContestedState,
} from './pull-merge';
import { loadMirrorRowsByPage, recordLookup, saveMirrorRowState, syncTaskPageState } from './state';

interface ChangeOutcome {
  readonly written: number;
  readonly conflicts: number;
}

/**
 * Adopt a row someone created in Notion as a new Docket record, and map it to its page.
 *
 * @remarks
 * A complete page body becomes the description. When the body cannot be read in full, the legacy
 * Description column is used, since a new record has no description of its own to protect. An
 * unread body is never marked for the access retry: Docket's copy of it is incomplete, and retrying
 * would replace the page someone wrote in Notion.
 */
async function adoptPulledRow(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  change: MirrorChange,
  { bindings, refs, records }: PullPass,
): Promise<string | undefined> {
  const pulled = await readPulledRow(ctx.mirror, design.entityType, bindings, change);
  const values = { ...pulled.properties, ...pulled.values };
  const entityId = await adoptSourceEntity(ctx, design.entityType, values);
  if (entityId === undefined) return undefined;
  records.invalidate();
  const record = await records.get(entityId);
  const state =
    record === undefined ? undefined : recordSyncState(design.entityType, bindings, record, refs);
  const anchorPatch =
    state !== undefined ? { propertyAnchors: state.anchors, bodyHash: state.bodyHash } : {};
  const bodyPatch = pulledBodyStateColumns(pulled.pageContent);
  await db.insert(notionMirrorRow).values({
    organizationId: ctx.orgId,
    integrationId: ctx.integrationId,
    entityType: design.entityType,
    entityId,
    externalPageId: change.externalPageId,
    externalUpdatedAt: new Date(change.externalUpdatedAt),
    lastPushedAt: new Date(change.externalUpdatedAt),
    contentHash: state?.contentHash ?? '',
    ...anchorPatch,
    ...bodyPatch,
  });
  await syncTaskPageState(ctx, design, {
    taskId: entityId,
    externalPageId: change.externalPageId,
    ...anchorPatch,
    ...bodyPatch,
  });
  return entityId;
}

/** Apply an accepted remote update onto Docket and recompute the post-pull content hash. */
async function applyPulledRowUpdate(input: PlannedChangeInput): Promise<boolean> {
  const { rowCtx, change, local, localRecord } = input;
  if (local === undefined) return false;
  const { ctx, design, pass } = rowCtx;
  const { values, pageContent } = await readPulledRow(
    ctx.mirror,
    design.entityType,
    pass.bindings,
    change,
  );
  const applied = await applySourceEntityValues(
    ctx,
    design.entityType,
    local.entityId,
    values,
    sourceEntityRevision(localRecord),
  );
  if (!applied) return false;
  // Recompute the content hash from Docket's post-pull row so the upcoming projection pass does
  // not push the exact same pulled values back to Notion.
  pass.records.invalidate();
  const record = await pass.records.get(local.entityId);
  const state =
    record === undefined
      ? undefined
      : recordSyncState(design.entityType, pass.bindings, record, pass.refs);
  await saveMirrorRowState(ctx, design, {
    where: eq(notionMirrorRow.id, local.mirrorRowId),
    taskId: local.entityId,
    externalPageId: local.externalPageId,
    externalUpdatedAt: new Date(change.externalUpdatedAt),
    state,
    body: pulledBodyStateColumns(pageContent),
  });
  return true;
}

/** Trash a Notion page for a locally archived entity and mark its mirror row deleted. */
async function trashPulledRow(
  ctx: MirrorContext,
  dataSourceId: string,
  local: LoadedMirrorRow,
): Promise<void> {
  await ctx.mirror.writeRow({
    kind: 'delete',
    dataSourceId,
    externalPageId: local.externalPageId,
  });
  await db
    .update(notionMirrorRow)
    .set({ deletedAt: ctx.now })
    .where(eq(notionMirrorRow.id, local.mirrorRowId));
}

/** Plan the reconciliation action for one remote Notion change. */
function planChangeForLocalRow(
  rowCtx: PullRowContext,
  change: MirrorChange,
  local: LoadedMirrorRow | undefined,
  localRecord: MirrorEntityRecord | undefined,
): MirrorAction {
  const { design, pass } = rowCtx;
  const direction = MIRROR_ENTITY_SPECS[design.entityType].direction;
  const plannedLocal =
    local === undefined
      ? undefined
      : {
          ...local,
          currentContentHash:
            localRecord === undefined
              ? local.contentHash
              : recordSyncState(design.entityType, pass.bindings, localRecord, pass.refs)
                  .contentHash,
        };
  return planMirrorRow(plannedLocal, change, direction);
}

/** Execute one planned pull-back action and return its write and conflict tallies. */
async function handlePlannedChange(input: PlannedChangeInput): Promise<ChangeOutcome> {
  const { rowCtx, change, local, action } = input;
  const { ctx, design, dataSourceId, pass, adoptedPages } = rowCtx;

  if (action.kind === 'adopt') {
    const entityId = await adoptPulledRow(ctx, design, change, pass);
    if (entityId !== undefined) adoptedPages.set(entityId, change.externalPageId);
    return { written: entityId === undefined ? 0 : 1, conflicts: 0 };
  }
  if (action.kind === 'pull') {
    const applied = await applyPulledRowUpdate(input);
    return { written: applied ? 1 : 0, conflicts: 0 };
  }
  if (action.kind === 'trash' && local !== undefined) {
    await trashPulledRow(ctx, dataSourceId, local);
    return { written: 1, conflicts: 0 };
  }
  if (action.kind === 'push' || action.kind === 'create') {
    const contested = await readContestedState(rowCtx, change, action);
    const conflicts = await maybeRecordTaskConflict(
      rowCtx,
      local,
      action.kind === 'push' ? action.conflict : undefined,
      contested,
    );
    const pushed = await mergeAndPushPulledRow(input, contested);
    return { written: pushed ? 1 : 0, conflicts };
  }
  return { written: 0, conflicts: 0 };
}

/**
 * Read Notion's edits back into Docket for one designed database.
 *
 * @remarks
 * Every conflict is recorded **before** the push that overwrites it, via `recordSyncConflict`, so
 * the losing value survives in the task's own history rather than being lost on crash.
 *
 * @param ctx - The sync context.
 * @param design - The database to read.
 * @param budget - Remaining Notion writes this pass may spend.
 * @param refs - The pass's reference maps.
 * @returns what the pass wrote, including how many conflicts it recorded.
 */
export async function pullBackEntity(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  budget: number,
  refs: MirrorReferences,
): Promise<MirrorPassResult> {
  const dataSourceId = design.externalDataSourceId;
  if (dataSourceId === null) return EMPTY_PASS;

  const since = design.lastPulledAt?.toISOString();
  const changes = await ctx.mirror.queryChanges(dataSourceId, since);
  const mirrors = await loadMirrorRowsByPage(ctx.integrationId, design.entityType);

  const adoptedPages = new Map<string, string>();
  for (const row of mirrors.values()) adoptedPages.set(row.entityId, row.externalPageId);

  const rowCtx: PullRowContext = {
    ctx,
    design,
    dataSourceId,
    pass: {
      bindings: orderedColumns(design.propertyMap),
      refs,
      records: recordLookup(ctx.orgId, ctx.integrationId, design.entityType),
    },
    adoptedPages,
  };

  let written = 0;
  let conflicts = 0;
  let complete = true;

  for (const change of changes) {
    if (written >= budget) {
      complete = false;
      break;
    }
    const local = mirrors.get(change.externalPageId);
    const localRecord = await rowCtx.pass.records.get(local?.entityId);
    const action = planChangeForLocalRow(rowCtx, change, local, localRecord);
    if (action.kind === 'noop') continue;

    const outcome = await handlePlannedChange({ rowCtx, change, local, localRecord, action });
    written += outcome.written;
    conflicts += outcome.conflicts;
  }

  if (complete) {
    await db
      .update(notionMirrorDatabase)
      .set({ lastPulledAt: ctx.now })
      .where(eq(notionMirrorDatabase.id, design.id));
  }

  return {
    written,
    conflicts,
    complete,
    unresolvedPending: 0,
    unresolvedPermanent: 0,
    pageByEntityId: adoptedPages,
  };
}
