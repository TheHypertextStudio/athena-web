/**
 * `@docket/api` — entity row projection into Notion mirror databases.
 */
import type { MirrorRowResult } from '@docket/connections/notion/mirror-port';
import { orderedColumns } from '@docket/connections/notion/mirror-schema';
import type {
  MirrorReferences,
  ResolvedMirrorValues,
} from '@docket/connections/notion/mirror-values';
import { ProviderError } from '@docket/connections/provider-error';
import { db, notionMirrorDatabase, notionMirrorRow } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import {
  bodyStateColumns,
  recordSyncState,
  writePageBody,
  type RecordSyncState,
} from '../notion-mirror-body';
import type { MirrorDatabaseRow } from '../notion-mirror-design';
import type { MirrorEntityRecord } from '../notion-mirror-entities';
import { loadEntityRows } from '../notion-mirror-entities';
import { contentChanged } from '../notion-mirror-plan';
import {
  EMPTY_PASS,
  type LoadedMirrorRow,
  type MirrorContext,
  type MirrorPassResult,
} from './contracts';
import {
  createOutcomeIsAmbiguous,
  loadCreationIntents,
  loadMirrorRows,
  pendingCreateConfirmation,
  saveMirrorRowState,
} from './state';

interface ProjectRowInput {
  readonly ctx: MirrorContext;
  readonly design: MirrorDatabaseRow;
  readonly dataSourceId: string;
  readonly record: MirrorEntityRecord;
  readonly existing: LoadedMirrorRow | undefined;
  readonly syncState: RecordSyncState;
  readonly creationIntents: Map<string, string>;
  readonly pageByEntityId: Map<string, string>;
}

/** Count retryable vs permanent unresolved references for one projected record. */
function tallyUnresolved(resolved: ResolvedMirrorValues): {
  pending: number;
  permanent: number;
} {
  let pending = 0;
  let permanent = 0;
  for (const ref of resolved.unresolved) {
    if (ref.retryable) pending += 1;
    else permanent += 1;
  }
  return { pending, permanent };
}

/** Create a new Notion page guarded by a durable creation-intent row. */
async function createProjectedRow(input: ProjectRowInput): Promise<'created' | 'pending'> {
  const { ctx, design, dataSourceId, record, syncState, creationIntents, pageByEntityId } = input;
  if (creationIntents.get(record.entityId) !== undefined) {
    return 'pending';
  }
  const [intent] = await db
    .insert(notionMirrorRow)
    .values({
      organizationId: ctx.orgId,
      integrationId: ctx.integrationId,
      entityType: design.entityType,
      entityId: record.entityId,
      externalPageId: null,
      contentHash: syncState.contentHash,
      propertyAnchors: syncState.anchors,
      bodyHash: syncState.bodyHash,
    })
    .returning({ id: notionMirrorRow.id });
  if (!intent) throw new Error('Notion mirror row intent did not return an id');
  creationIntents.set(record.entityId, intent.id);

  let result: MirrorRowResult | undefined;
  try {
    result = await ctx.mirror.writeRow({
      kind: 'create',
      dataSourceId,
      properties: syncState.projected.properties,
    });
    if (result === undefined) {
      throw new ProviderError('Notion accepted a page create without returning its page', {
        provider: 'notion',
        kind: 'provider',
      });
    }
  } catch (error) {
    if (createOutcomeIsAmbiguous(error)) {
      throw pendingCreateConfirmation(error);
    }
    await db.delete(notionMirrorRow).where(eq(notionMirrorRow.id, intent.id));
    creationIntents.delete(record.entityId);
    throw error;
  }

  const pageContent = await writePageBody(
    ctx.mirror,
    design.entityType,
    result.externalPageId,
    syncState.body,
    null,
  );
  const pushedAt = new Date(pageContent?.externalUpdatedAt ?? result.externalUpdatedAt);
  await saveMirrorRowState(ctx, design, {
    where: eq(notionMirrorRow.id, intent.id),
    taskId: record.entityId,
    externalPageId: result.externalPageId,
    externalUpdatedAt: pushedAt,
    lastPushedAt: pushedAt,
    state: syncState,
    body: bodyStateColumns(pageContent),
  });
  pageByEntityId.set(record.entityId, result.externalPageId);
  creationIntents.delete(record.entityId);
  return 'created';
}

/** Retry only the page body request when properties match and body access was previously denied. */
async function retryInaccessibleBody(input: ProjectRowInput): Promise<boolean> {
  const { ctx, design, record, existing, syncState } = input;
  if (existing === undefined) return false;
  if (syncState.body === undefined || existing.bodyState !== 'inaccessible') return false;
  const pageContent = await writePageBody(
    ctx.mirror,
    design.entityType,
    existing.externalPageId,
    syncState.body,
    existing,
  );
  const retriedAt = pageContent?.externalUpdatedAt;
  await saveMirrorRowState(ctx, design, {
    where: eq(notionMirrorRow.id, existing.mirrorRowId),
    taskId: record.entityId,
    externalPageId: existing.externalPageId,
    ...(retriedAt !== undefined
      ? { externalUpdatedAt: new Date(retriedAt), lastPushedAt: new Date(retriedAt) }
      : {}),
    body: bodyStateColumns(pageContent),
  });
  return true;
}

/** Push changed properties and page body for an already-linked mirror row. */
async function updateProjectedRow(input: ProjectRowInput): Promise<void> {
  const { ctx, design, dataSourceId, record, existing, syncState } = input;
  if (existing === undefined) return;
  const result = await ctx.mirror.writeRow({
    kind: 'update',
    dataSourceId,
    externalPageId: existing.externalPageId,
    properties: syncState.projected.properties,
  });
  if (result === undefined) return;
  const pageContent = await writePageBody(
    ctx.mirror,
    design.entityType,
    result.externalPageId,
    syncState.body,
    existing,
  );
  const pushedAt = new Date(pageContent?.externalUpdatedAt ?? result.externalUpdatedAt);
  await saveMirrorRowState(ctx, design, {
    where: and(
      eq(notionMirrorRow.integrationId, ctx.integrationId),
      eq(notionMirrorRow.entityType, design.entityType),
      eq(notionMirrorRow.entityId, record.entityId),
    ),
    taskId: record.entityId,
    externalPageId: result.externalPageId,
    externalUpdatedAt: pushedAt,
    lastPushedAt: pushedAt,
    state: syncState,
    body: bodyStateColumns(pageContent),
  });
}

/** Reconcile one local record against its Notion mirror page. */
async function projectSingleRecord(
  input: ProjectRowInput,
): Promise<'written' | 'skipped' | 'pending'> {
  if (input.existing === undefined) {
    return (await createProjectedRow(input)) === 'pending' ? 'pending' : 'written';
  }
  if (!contentChanged(input.existing, input.syncState.contentHash)) {
    return (await retryInaccessibleBody(input)) ? 'written' : 'skipped';
  }
  await updateProjectedRow(input);
  return 'written';
}

/**
 * Push Docket's rows into one designed database.
 *
 * @remarks
 * Only rows whose projected values actually changed are written — the content hash makes an
 * entity whose `updated_at` moved for an unrelated reason free.
 *
 * A row whose person column cannot be resolved yet is still written, minus that one property,
 * rather than held back.
 *
 * @param ctx - The sync context.
 * @param design - The database to project into.
 * @param budget - Remaining Notion writes this pass may spend.
 * @param refs - The reference maps, loaded once for the whole pass.
 * @returns what the pass wrote, including the pages it now has for this entity.
 */
export async function projectEntity(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  budget: number,
  refs: MirrorReferences,
): Promise<MirrorPassResult> {
  const dataSourceId = design.externalDataSourceId;
  if (dataSourceId === null) return EMPTY_PASS;

  const bindings = orderedColumns(design.propertyMap);
  const records = await loadEntityRows(ctx.orgId, ctx.integrationId, design.entityType);
  const mirrors = await loadMirrorRows(ctx.integrationId, design.entityType);
  const creationIntents = await loadCreationIntents(ctx.integrationId, design.entityType);

  const pageByEntityId = new Map<string, string>();
  for (const [entityId, row] of mirrors) pageByEntityId.set(entityId, row.externalPageId);

  let written = 0;
  let wroteEveryRow = true;
  let unresolvedPending = 0;
  let unresolvedPermanent = 0;
  for (const record of records) {
    if (written >= budget) {
      wroteEveryRow = false;
      break;
    }
    const syncState = recordSyncState(design.entityType, bindings, record, refs);
    const unresolved = tallyUnresolved(syncState.resolved);
    unresolvedPending += unresolved.pending;
    unresolvedPermanent += unresolved.permanent;

    const outcome = await projectSingleRecord({
      ctx,
      design,
      dataSourceId,
      record,
      existing: mirrors.get(record.entityId),
      syncState,
      creationIntents,
      pageByEntityId,
    });
    if (outcome === 'pending') {
      wroteEveryRow = false;
      unresolvedPending += 1;
      break;
    }
    if (outcome === 'written') written += 1;
  }

  await db
    .update(notionMirrorDatabase)
    .set({ lastPushedAt: ctx.now, rowCount: records.length })
    .where(eq(notionMirrorDatabase.id, design.id));

  return {
    written,
    conflicts: 0,
    complete: wroteEveryRow && unresolvedPending === 0,
    unresolvedPending,
    unresolvedPermanent,
    pageByEntityId,
    wroteEveryRow,
  };
}
