/**
 * `@docket/api` — persistence helpers, reference maps, and creation-intent recovery for the
 * Notion mirror reconciler.
 */
import type { NotionMirrorEntity } from '@docket/connections/notion/mirror-contract';
import type { MirrorEntityPages, MirrorReferences } from '@docket/connections/notion/mirror-values';
import { ProviderError } from '@docket/connections/provider-error';
import { db, notionMirrorDatabase, notionMirrorRow } from '@docket/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';

import { externalActorReverseMap } from '../integration-identity';
import type { MirrorDatabaseRow } from '../notion-mirror-design';
import { loadEntityRows, type MirrorEntityRecord } from '../notion-mirror-entities';
import { upsertLinkedPageState } from '../sync-notion';
import type {
  LoadedMirrorRow,
  MirrorContext,
  MirrorRowSaveInput,
  RecordLookup,
  TaskPageStateInput,
} from './contracts';

type MirrorRowSelect = typeof notionMirrorRow.$inferSelect;
type MirrorBodyState = 'complete' | 'truncated' | 'inaccessible';

/** Parse stored body state without widening unexpected database strings. */
function parseBodyState(value: string | null): MirrorBodyState | undefined {
  if (value === 'complete' || value === 'truncated' || value === 'inaccessible') {
    return value;
  }
  return undefined;
}

/** Project a stored mirror row onto the planner's input shape. */
function toLocalRow(row: MirrorRowSelect): LoadedMirrorRow {
  if (row.externalPageId === null) {
    throw new Error('Notion mirror row has no external page anchor');
  }
  const bodyState = parseBodyState(row.bodyState);
  return {
    mirrorRowId: row.id,
    entityId: row.entityId,
    externalPageId: row.externalPageId,
    updatedAt: row.updatedAt,
    externalUpdatedAt: row.externalUpdatedAt,
    lastPushedAt: row.lastPushedAt,
    contentHash: row.contentHash,
    propertyAnchors: row.propertyAnchors,
    bodyHash: row.bodyHash,
    ...(bodyState !== undefined ? { bodyState } : {}),
    archived: row.deletedAt !== null,
  };
}

/** Load enabled, unarchived mirror database designs for one integration. */
export async function loadEnabledDesigns(
  orgId: string,
  integrationId: string,
): Promise<MirrorDatabaseRow[]> {
  return await db
    .select()
    .from(notionMirrorDatabase)
    .where(
      and(
        eq(notionMirrorDatabase.organizationId, orgId),
        eq(notionMirrorDatabase.integrationId, integrationId),
        eq(notionMirrorDatabase.enabled, true),
        isNull(notionMirrorDatabase.archivedAt),
      ),
    );
}

/** Query mirror rows whose Notion page creation has not yet been confirmed. */
export async function queryPendingIntents(
  integrationId: string,
  entityType: NotionMirrorEntity,
): Promise<MirrorRowSelect[]> {
  return await db
    .select()
    .from(notionMirrorRow)
    .where(
      and(
        eq(notionMirrorRow.integrationId, integrationId),
        eq(notionMirrorRow.entityType, entityType),
        isNull(notionMirrorRow.externalPageId),
        isNull(notionMirrorRow.deletedAt),
      ),
    );
}

/** Query mirror rows anchored to an external Notion page. */
async function queryMirrorRows(
  integrationId: string,
  entityType: NotionMirrorEntity,
  activeOnly: boolean,
): Promise<MirrorRowSelect[]> {
  return await db
    .select()
    .from(notionMirrorRow)
    .where(
      and(
        eq(notionMirrorRow.integrationId, integrationId),
        eq(notionMirrorRow.entityType, entityType),
        isNotNull(notionMirrorRow.externalPageId),
        ...(activeOnly ? [isNull(notionMirrorRow.deletedAt)] : []),
      ),
    );
}

/** Load this entity's mirror rows, keyed by Docket entity id. */
export async function loadMirrorRows(
  integrationId: string,
  entityType: NotionMirrorEntity,
): Promise<Map<string, LoadedMirrorRow>> {
  const rows = await queryMirrorRows(integrationId, entityType, true);
  return new Map(rows.map((row) => [row.entityId, toLocalRow(row)]));
}

/** Load unfinished page creates, keyed by Docket entity id. */
export async function loadCreationIntents(
  integrationId: string,
  entityType: NotionMirrorEntity,
): Promise<Map<string, string>> {
  const rows = await queryPendingIntents(integrationId, entityType);
  return new Map(rows.map((row) => [row.entityId, row.id]));
}

/** Load this entity's mirror rows, keyed by Notion page id. */
export async function loadMirrorRowsByPage(
  integrationId: string,
  entityType: NotionMirrorEntity,
): Promise<Map<string, LoadedMirrorRow>> {
  const rows = await queryMirrorRows(integrationId, entityType, false);
  return new Map(
    rows.flatMap((row) =>
      row.externalPageId === null ? [] : [[row.externalPageId, toLocalRow(row)]],
    ),
  );
}

/** Sync `notion_linked_page_state` when the mirrored entity is a task. */
export async function syncTaskPageState(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  state: TaskPageStateInput,
): Promise<void> {
  if (design.entityType === 'task') {
    await upsertLinkedPageState({
      organizationId: ctx.orgId,
      integrationId: ctx.integrationId,
      ...state,
    });
  }
}

/** Persist updated mirror row state and sync task-level linked page state when applicable. */
export async function saveMirrorRowState(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  input: MirrorRowSaveInput,
): Promise<void> {
  const { state, body } = input;
  const anchorPatch =
    state !== undefined ? { propertyAnchors: state.anchors, bodyHash: state.bodyHash } : {};
  await db
    .update(notionMirrorRow)
    .set({
      externalPageId: input.externalPageId,
      ...(input.externalUpdatedAt !== undefined
        ? { externalUpdatedAt: input.externalUpdatedAt }
        : {}),
      ...(input.lastPushedAt !== undefined ? { lastPushedAt: input.lastPushedAt } : {}),
      ...(state !== undefined ? { contentHash: state.contentHash } : {}),
      ...anchorPatch,
      ...body,
    })
    .where(input.where);
  await syncTaskPageState(ctx, design, {
    taskId: input.taskId,
    externalPageId: input.externalPageId,
    ...anchorPatch,
    ...body,
  });
}

/**
 * Load every id map the pass needs to turn references into Notion ids.
 *
 * @remarks
 * Per-pass rather than per-row: the maps are small, they are read by every entity with a relation
 * or person column, and re-reading them per row would turn a projection into a query storm.
 *
 * Only entities the pass will actually project get an entry. An absent entry is meaningful — it
 * says the target database is disabled or unprovisioned, so references to it can never resolve and
 * must be reported as permanent rather than deferred forever.
 *
 * Every entity starts `settled: false`, because at load time none has been projected yet.
 *
 * @param ctx - The sync context.
 * @param entities - The entities this pass will project.
 * @returns the reference maps for the start of the pass.
 */
export async function loadReferences(
  ctx: MirrorContext,
  entities: readonly NotionMirrorEntity[],
): Promise<MirrorReferences> {
  const [notionUserByActor, rowsPerEntity] = await Promise.all([
    externalActorReverseMap(ctx.integrationId),
    Promise.all(entities.map((entity) => loadMirrorRows(ctx.integrationId, entity))),
  ]);

  const pages = new Map<NotionMirrorEntity, MirrorEntityPages>();
  entities.forEach((entity, index) => {
    const pageByEntityId = new Map<string, string>();
    for (const [entityId, row] of rowsPerEntity[index] ?? []) {
      pageByEntityId.set(entityId, row.externalPageId);
    }
    pages.set(entity, { pageByEntityId, settled: false });
  });

  return { notionUserByActor, pages };
}

/**
 * Fold one entity's freshly written pages back into the pass's reference maps.
 *
 * @remarks
 * Called after each entity projects, so everything projected later points at real pages rather
 * than waiting a whole sweep. `settled` is what turns "not written yet" into "will never be
 * written": once an entity has projected to completion, an id with no page is one its loader does
 * not project at all, and reporting that as retryable would keep the pass permanently unfinished.
 *
 * @param refs - The maps so far.
 * @param entity - The entity just projected.
 * @param pageByEntityId - Its pages, including any created in this pass.
 * @param settled - Whether that projection ran to completion.
 * @returns the updated maps.
 */
export function withProjectedPages(
  refs: MirrorReferences,
  entity: NotionMirrorEntity,
  pageByEntityId: ReadonlyMap<string, string>,
  settled: boolean,
): MirrorReferences {
  const pages = new Map(refs.pages);
  pages.set(entity, { pageByEntityId, settled });
  return { notionUserByActor: refs.notionUserByActor, pages };
}

/**
 * A per-pass, invalidate-on-write view of one entity's projectable records.
 *
 * @remarks
 * Caching outright is unsafe because `applyPulledValues` and `adoptEntity` mutate the record
 * whose hash is about to be recomputed, so the set is loaded lazily and dropped whenever the pass
 * writes.
 *
 * @param orgId - The tenant.
 * @param integrationId - The Notion integration.
 * @param entityType - Which entity to read.
 * @returns the lookup.
 */
export function recordLookup(
  orgId: string,
  integrationId: string,
  entityType: NotionMirrorEntity,
): RecordLookup {
  let cached: Map<string, MirrorEntityRecord> | null = null;
  return {
    get: async (entityId) => {
      if (entityId === undefined) return undefined;
      cached ??= new Map(
        (await loadEntityRows(orgId, integrationId, entityType)).map((record) => [
          record.entityId,
          record,
        ]),
      );
      return cached.get(entityId);
    },
    invalidate: () => {
      cached = null;
    },
  };
}

/** Whether a failed create may have reached Notion before Docket lost the response. */
export function createOutcomeIsAmbiguous(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return true;
  if (error.kind === 'network' || error.kind === 'ambiguous' || error.kind === 'unknown') {
    return true;
  }
  if (error.status === undefined) return error.kind === 'provider';
  return error.status >= 500 && error.status !== 529;
}

/** Describe a create whose provider result Docket must confirm before it can write again. */
export function pendingCreateConfirmation(cause?: unknown): ProviderError<'notion'> {
  return new ProviderError(
    'Docket is waiting for Notion to confirm one page creation. It will keep checking without creating a duplicate.',
    { provider: 'notion', kind: 'ambiguous', ...(cause !== undefined ? { cause } : {}) },
  );
}

/** Recover one entity's unconfirmed page creation intent when Notion uniquely confirms it. */
async function recoverDesignCreationIntent(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  botId: string,
  linkedPageIds: Set<string>,
): Promise<boolean> {
  const dataSourceId = design.externalDataSourceId;
  if (dataSourceId === null) return false;
  const intents = await queryPendingIntents(ctx.integrationId, design.entityType);
  const intent = intents[0];
  if (intent === undefined) return false;
  if (intents.length > 1) {
    throw new Error(
      `Docket is waiting for Notion to confirm multiple ${design.entityType} page creates; Docket will not guess which pages belong to them.`,
    );
  }
  const createdRows = await ctx.mirror.queryCreatedRows(
    dataSourceId,
    intent.createdAt.toISOString(),
  );
  const candidates = createdRows.filter(
    (page) => page.createdBy === botId && !linkedPageIds.has(page.externalPageId),
  );
  if (candidates.length > 1) {
    throw new Error(
      `Notion returned more than one unlinked ${design.entityType} page for one pending create; Docket will not guess which page to use.`,
    );
  }
  const page = candidates[0];
  if (page === undefined) throw pendingCreateConfirmation();
  const updatedAt = new Date(page.externalUpdatedAt);
  await db
    .update(notionMirrorRow)
    .set({
      externalPageId: page.externalPageId,
      externalUpdatedAt: updatedAt,
      lastPushedAt: updatedAt,
    })
    .where(eq(notionMirrorRow.id, intent.id));
  linkedPageIds.add(page.externalPageId);
  return true;
}

/** Attach pages from ambiguous create responses before pull-back can mistake them for new work. */
export async function recoverCreationIntents(
  ctx: MirrorContext,
  designs: readonly MirrorDatabaseRow[],
): Promise<number> {
  let recovered = 0;
  const botId = await ctx.mirror.botId();
  const linkedRows = await db
    .select({ externalPageId: notionMirrorRow.externalPageId })
    .from(notionMirrorRow)
    .where(
      and(
        eq(notionMirrorRow.integrationId, ctx.integrationId),
        isNotNull(notionMirrorRow.externalPageId),
      ),
    );
  const linkedPageIds = new Set(
    linkedRows.flatMap((row) => (row.externalPageId === null ? [] : [row.externalPageId])),
  );
  for (const design of designs) {
    if (await recoverDesignCreationIntent(ctx, design, botId, linkedPageIds)) {
      recovered += 1;
    }
  }
  return recovered;
}
