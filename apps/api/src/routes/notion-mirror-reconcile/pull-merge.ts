/**
 * `@docket/api` — conflict logging and two-way merge helpers for Notion mirror pull-back.
 */
import type { MirrorChange } from '@docket/connections/notion/mirror-port';
import { MIRROR_ENTITY_SPECS } from '@docket/connections/notion/mirror-schema';
import { type MirrorValue, readMirrorProperties } from '@docket/connections/notion/mirror-values';
import { notionMirrorRow } from '@docket/db';
import { eq } from 'drizzle-orm';

import {
  bodyStateColumns,
  type PageBodyRead,
  readPageBody,
  recordSyncState,
  remoteOnlyChanges,
  writePageBody,
} from '../notion-mirror-body';
import type { MirrorDatabaseRow } from '../notion-mirror-design';
import type { MirrorEntityRecord } from '../notion-mirror-entities';
import type { MirrorAction, MirrorConflict } from '../notion-mirror-plan';
import { applySourceEntityValues } from '../notion-mirror-pull';
import { recordSyncConflict } from '../sync-notion';
import type { LoadedMirrorRow, MirrorContext, PullPass } from './contracts';
import { saveMirrorRowState } from './state';

/** Shared context carried across rows of one pull-back pass. */
export interface PullRowContext {
  readonly ctx: MirrorContext;
  readonly design: MirrorDatabaseRow;
  readonly dataSourceId: string;
  readonly pass: PullPass;
  readonly adoptedPages: Map<string, string>;
}

/** Input passed to row-level pull-back action handlers. */
export interface PlannedChangeInput {
  readonly rowCtx: PullRowContext;
  readonly change: MirrorChange;
  readonly local: LoadedMirrorRow | undefined;
  readonly localRecord: MirrorEntityRecord | undefined;
  readonly action: MirrorAction;
}

/** Remote property and body values read before a contested two-way push overwrites them. */
export interface ContestedState {
  readonly values: Record<string, MirrorValue> | undefined;
  readonly content: PageBodyRead | undefined;
}

/** Read a Notion rich-text value without guessing at non-text property shapes. */
function mirrorText(
  values: Readonly<Record<string, MirrorValue>>,
  field: string,
): string | undefined {
  const v = values[field];
  return v?.kind === 'text' ? (v.value ?? '') : undefined;
}

/** Read Notion's date value in the format the conflict ledger already uses. */
function mirrorDate(
  values: Readonly<Record<string, MirrorValue>>,
  field: string,
): string | null | undefined {
  const v = values[field];
  return v?.kind === 'date' ? v.value : undefined;
}

/** Read contested remote properties and body for two-way merges before Docket overwrites them. */
export async function readContestedState(
  rowCtx: PullRowContext,
  change: MirrorChange,
  action: MirrorAction,
): Promise<ContestedState> {
  const direction = MIRROR_ENTITY_SPECS[rowCtx.design.entityType].direction;
  if (action.kind !== 'push' || action.conflict === undefined || direction !== 'two_way') {
    return { values: undefined, content: undefined };
  }
  const values = readMirrorProperties(rowCtx.pass.bindings, change.properties);
  const content = await readPageBody(
    rowCtx.ctx.mirror,
    rowCtx.design.entityType,
    change.externalPageId,
  );
  return { values, content };
}

/** Record a losing remote edit in the task conflict ledger before the push overwrites it. */
export async function maybeRecordTaskConflict(
  rowCtx: PullRowContext,
  local: LoadedMirrorRow | undefined,
  conflict: MirrorConflict | undefined,
  contested: ContestedState,
): Promise<number> {
  if (
    conflict === undefined ||
    local === undefined ||
    contested.values === undefined ||
    rowCtx.design.entityType !== 'task'
  ) {
    return 0;
  }
  const { ctx } = rowCtx;
  await recordSyncConflict(ctx.orgId, ctx.actorId, ctx.integrationId, 'notion', local.entityId, {
    externalId: local.externalPageId,
    remoteUpdatedAt: conflict.remoteUpdatedAt,
    localUpdatedAt: conflict.localUpdatedAt,
    remoteTitle: mirrorText(contested.values, 'title') ?? '',
    remoteBody: contested.content?.state === 'complete' ? contested.content.markdown : null,
    remoteDueDate: mirrorDate(contested.values, 'dueDate'),
    remoteCompleted: undefined,
  });
  return 1;
}

/** Apply remote-only field changes on a contested two-way push and return the refreshed record. */
async function mergeRemoteOnlyFields(
  input: PlannedChangeInput,
  record: MirrorEntityRecord,
  contested: ContestedState,
): Promise<MirrorEntityRecord | undefined> {
  const { rowCtx, local, action } = input;
  const { ctx, design, pass } = rowCtx;
  if (
    action.kind !== 'push' ||
    action.conflict === undefined ||
    local === undefined ||
    contested.values === undefined
  ) {
    return record;
  }
  const remoteOnly = remoteOnlyChanges({
    entity: design.entityType,
    bindings: pass.bindings,
    refs: pass.refs,
    record,
    anchors: local,
    remoteValues: contested.values,
    remoteContent: contested.content,
  });
  if (Object.keys(remoteOnly).length === 0) return record;
  await applySourceEntityValues(
    ctx,
    design.entityType,
    local.entityId,
    remoteOnly,
    record.updatedAt,
  );
  pass.records.invalidate();
  return await pass.records.get(local.entityId);
}

/** Merge remote-only fields when contested on two-way sync, then push Docket's values. */
export async function mergeAndPushPulledRow(
  input: PlannedChangeInput,
  contested: ContestedState,
): Promise<boolean> {
  const { rowCtx, change, local, localRecord, action } = input;
  const { ctx, design, dataSourceId, pass, adoptedPages } = rowCtx;
  const initialRecord = localRecord ?? (await pass.records.get(local?.entityId));
  if (initialRecord === undefined) return false;

  const record = await mergeRemoteOnlyFields(input, initialRecord, contested);
  if (record === undefined) return false;

  const syncState = recordSyncState(design.entityType, pass.bindings, record, pass.refs);
  const result = await ctx.mirror.writeRow(
    action.kind === 'create'
      ? { kind: 'create', dataSourceId, properties: syncState.projected.properties }
      : {
          kind: 'update',
          dataSourceId,
          externalPageId: change.externalPageId,
          properties: syncState.projected.properties,
        },
  );
  if (result !== undefined && local !== undefined) {
    const pageContent = await writePageBody(
      ctx.mirror,
      design.entityType,
      result.externalPageId,
      syncState.body,
      local,
    );
    const pushedAt = new Date(pageContent?.externalUpdatedAt ?? result.externalUpdatedAt);
    await saveMirrorRowState(ctx, design, {
      where: eq(notionMirrorRow.id, local.mirrorRowId),
      taskId: local.entityId,
      externalPageId: result.externalPageId,
      externalUpdatedAt: pushedAt,
      lastPushedAt: pushedAt,
      state: syncState,
      body: bodyStateColumns(pageContent),
    });
    adoptedPages.set(local.entityId, result.externalPageId);
  }
  return true;
}
