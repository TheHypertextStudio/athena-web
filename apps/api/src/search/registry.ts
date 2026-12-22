import { asc, eq, gt } from 'drizzle-orm';

import { cachedHandlesForUsers } from '../lib/identity/atproto-handles';
import { attachmentText } from './attachment-text';
import { activitySearchProjectors } from './projectors/activity';
import { calendarSearchProjectors } from './projectors/calendar';
import { contentSearchProjectors } from './projectors/content';
import { peopleSearchProjectors } from './projectors/people';
import { resourceSearchProjectors } from './projectors/resources';
import { workSearchProjectors } from './projectors/work';
import type { SearchDocumentDraft, SearchProjector } from './types';

/** All source-table projectors that can materialize semantic search documents. */
export const searchProjectors: readonly SearchProjector[] = [
  ...peopleSearchProjectors,
  ...workSearchProjectors,
  ...contentSearchProjectors,
  ...calendarSearchProjectors,
  ...activitySearchProjectors,
  ...resourceSearchProjectors,
];

const projectorsBySourceTable = new Map(searchProjectors.map((p) => [p.sourceTable, p]));

/** Lookup a projector by source table, throwing for programmer/configuration errors. */
export function getSearchProjector(sourceTable: string): SearchProjector {
  const projector = projectorsBySourceTable.get(sourceTable);
  if (!projector) throw new Error(`No search projector registered for ${sourceTable}`);
  return projector;
}

/** Project an already-loaded row; used by unit tests and future write-through paths. */
export async function projectPreloadedSearchDocument(
  sourceTable: string,
  row: unknown,
): Promise<SearchDocumentDraft | null> {
  return getSearchProjector(sourceTable).project({
    entityId: typeof row === 'object' && row && 'id' in row ? String(row.id) : '',
    row,
  });
}

/** Fetch one source row by id and project it through the registered projector. */
export async function projectSearchDocumentFromSource(
  sourceTable: string,
  entityId: string,
): Promise<SearchDocumentDraft | null> {
  const row = await fetchSearchSourceRow(sourceTable, entityId);
  if (!row) return null;
  return projectPreloadedSearchDocument(sourceTable, row);
}

/** Fetch source rows for backfill. */
export async function listSearchSourceRows(
  sourceTable: string,
  limit: number,
  afterId?: string | null,
): Promise<readonly unknown[]> {
  const { db, table } = await resolveSourceTable(sourceTable);
  const query = db.select().from(table);
  const rows = afterId
    ? await query.where(gt(table.id, afterId)).orderBy(asc(table.id)).limit(limit)
    : await query.orderBy(asc(table.id)).limit(limit);
  return sourceTable === 'actor' ? withActorHandles(rows) : rows;
}

/**
 * Join each human actor's cached ATProto username onto its row, for the member projector.
 *
 * @remarks
 * Reads the cache only. Projection runs in the background and must not call people's servers;
 * the cache is refreshed by the surfaces that show usernames, and a change there re-projects the
 * person (see `lib/identity/atproto-handles.ts`).
 */
async function withActorHandles(rows: readonly unknown[]): Promise<readonly unknown[]> {
  const userIds = rows.map((row) =>
    typeof row === 'object' && row && 'userId' in row && typeof row.userId === 'string'
      ? row.userId
      : null,
  );
  const handles = await cachedHandlesForUsers(userIds);
  return rows.map((row, index) => {
    const userId = userIds[index];
    return userId && typeof row === 'object' && row
      ? { ...row, handle: handles.get(userId) ?? null }
      : row;
  });
}

async function fetchSearchSourceRow(sourceTable: string, entityId: string) {
  const schema = await import('@docket/db');
  const { db, table } = await resolveSourceTable(sourceTable);
  const rows = await db.select().from(table).where(eq(table.id, entityId)).limit(1);
  const row = rows[0] ?? null;
  if (!row) return null;
  if (sourceTable === 'actor') return (await withActorHandles([row]))[0] ?? null;
  if (sourceTable === 'attachment') {
    const file = row as typeof schema.attachment.$inferSelect;
    return { ...file, contentText: await attachmentText(file) };
  }
  if (sourceTable !== 'task') return row;
  const labelRows = await db
    .select({ labelId: schema.taskLabel.labelId })
    .from(schema.taskLabel)
    .where(eq(schema.taskLabel.taskId, entityId));
  const sourceIntegrationId = 'sourceIntegrationId' in row ? row.sourceIntegrationId : null;
  const providers =
    typeof sourceIntegrationId === 'string'
      ? await db
          .select({ provider: schema.integration.provider })
          .from(schema.integration)
          .where(eq(schema.integration.id, sourceIntegrationId))
          .limit(1)
      : [];
  return {
    ...row,
    sourceProvider: providers[0]?.provider ?? null,
    labelIds: labelRows.map((labelRow) => labelRow.labelId),
  };
}

async function resolveSourceTable(sourceTable: string) {
  const schema = await import('@docket/db');
  const tables = {
    organization: schema.organization,
    team: schema.team,
    actor: schema.actor,
    agent: schema.agent,
    agent_session: schema.agentSession,
    task: schema.task,
    project: schema.project,
    program: schema.program,
    initiative: schema.initiative,
    milestone: schema.milestone,
    cycle: schema.cycle,
    label: schema.label,
    saved_view: schema.savedView,
    comment: schema.comment,
    update: schema.update,
    attachment: schema.attachment,
    calendar_event: schema.calendarEvent,
    event: schema.event,
    external_resource: schema.externalResource,
  } as const;
  if (!(sourceTable in tables))
    throw new Error(`No search projector registered for ${sourceTable}`);
  const table = tables[sourceTable as keyof typeof tables];
  return { db: schema.db, table };
}
