/**
 * `@docket/api` — move one workspace's server-stamped history onto a demo clock.
 *
 * @remarks
 * Release captures render the app with the browser clock fixed on a past day, and the collateral
 * seed writes every date it chooses relative to that day. The server still stamps creation and
 * update times, activity, and plan confirmations with the real time of the seed, so a capture
 * shows a task "created" months after the day it pretends to be. This module rewrites those stamps
 * after the seed finishes, as one operation over the whole schema rather than a list of tables.
 *
 * The operation takes two windows. The source window runs from the workspace's own creation to the
 * moment of the call, which is the stretch of real time in which the seed wrote everything. The
 * target window is the stretch of demo time the history should appear to span. Every timestamp
 * column of every row the workspace owns is mapped linearly from the source window onto the target
 * window when its value falls inside the source window. A linear map keeps the order of events, so
 * the activity feed still reads in the order the seed wrote it. Values outside the source window
 * are left alone: due dates, project windows, and time blocks the seed set on the demo day are
 * already in demo time, and expiry times lie in the future.
 *
 * A row belongs to the workspace when it is the organization row itself, when it carries the
 * workspace's `organization_id`, when it carries the `hub_id` of a member's personal hub, or when a
 * single-column foreign key points at the organization or at a row that carries its
 * `organization_id`. The table list comes from the Drizzle schema at load time, so a table added
 * later is covered without a change here.
 *
 * This is demo tooling, not product behavior. Only `routes/internal-demo.ts` calls it, and that
 * route exists only when `APP_MODE` is `local` or `test`.
 */
import * as schema from '@docket/db';
import { db } from '@docket/db';
import { is, sql, type SQL } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';

import { rawResultRowCount } from './raw-result';

/** A closed stretch of time. */
export interface TimeWindow {
  /** The first instant of the window. */
  readonly from: Date;
  /** The last instant of the window. */
  readonly to: Date;
}

/** How a call moves the history: the real stretch it read and the demo stretch it wrote. */
export interface BackdateResult {
  /** The real-time window whose stamps were moved. */
  readonly source: TimeWindow;
  /** The demo-time window they were moved into. */
  readonly target: TimeWindow;
  /** Rows changed, keyed by table name; tables with no changed rows are omitted. */
  readonly tables: Readonly<Record<string, number>>;
  /** Tables whose own integrity guards refused the rewrite, keyed by the refusing constraint. */
  readonly skipped: Readonly<Record<string, string>>;
}

/** One timestamp column, with whether Postgres stores it with a time zone. */
interface StampColumn {
  readonly name: string;
  readonly withTimezone: boolean;
}

/** One table the operation rewrites, with the predicate that picks the workspace's rows. */
interface BackdateTable {
  readonly name: string;
  readonly columns: readonly StampColumn[];
  readonly owns: (organizationId: string) => SQL;
}

type TableConfig = ReturnType<typeof getTableConfig>;

/** Every Drizzle table the schema exports, once per table name. */
function schemaTables(): TableConfig[] {
  const byName = new Map<string, TableConfig>();
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    byName.set(config.name, config);
  }
  return [...byName.values()];
}

function hasColumn(config: TableConfig, name: string): boolean {
  return config.columns.some((column) => column.name === name);
}

/** Rows whose single-column foreign keys reach the organization or one of its rows. */
function foreignKeyOwnership(
  config: TableConfig,
  orgScoped: ReadonlySet<string>,
): ((organizationId: string) => SQL) | null {
  const links: { column: string; parent: string; parentColumn: string }[] = [];
  for (const foreignKey of config.foreignKeys) {
    const reference = foreignKey.reference();
    const [column] = reference.columns;
    const [parentColumn] = reference.foreignColumns;
    if (reference.columns.length !== 1 || !column || !parentColumn) continue;
    const parent = getTableConfig(reference.foreignTable).name;
    if (parent !== 'organization' && !orgScoped.has(parent)) continue;
    links.push({ column: column.name, parent, parentColumn: parentColumn.name });
  }
  if (links.length === 0) return null;
  return (organizationId) =>
    sql.join(
      links.map(({ column, parent, parentColumn }) =>
        parent === 'organization'
          ? sql`${sql.identifier(column)} = ${organizationId}`
          : sql`${sql.identifier(column)} IN (SELECT ${sql.identifier(parentColumn)} FROM ${sql.identifier(parent)} WHERE organization_id = ${organizationId})`,
      ),
      sql` OR `,
    );
}

/** The predicate that picks a table's workspace rows, or null when the table has none. */
function ownership(
  config: TableConfig,
  orgScoped: ReadonlySet<string>,
): ((organizationId: string) => SQL) | null {
  if (config.name === 'organization') return (organizationId) => sql`id = ${organizationId}`;
  if (hasColumn(config, 'organization_id')) {
    return (organizationId) => sql`organization_id = ${organizationId}`;
  }
  if (hasColumn(config, 'hub_id')) {
    return (organizationId) =>
      sql`hub_id IN (SELECT hub.id FROM hub JOIN actor ON actor.user_id = hub.user_id WHERE actor.organization_id = ${organizationId})`;
  }
  return foreignKeyOwnership(config, orgScoped);
}

/** Resolve, once, every table with timestamp columns and a way to find the workspace's rows. */
function backdateTables(): readonly BackdateTable[] {
  const configs = schemaTables();
  const orgScoped = new Set(
    configs.filter((config) => hasColumn(config, 'organization_id')).map(({ name }) => name),
  );
  const tables: BackdateTable[] = [];
  for (const config of configs) {
    const columns = config.columns
      .map((column) => ({ name: column.name, type: column.getSQLType() }))
      .filter(({ type }) => type.startsWith('timestamp'))
      .map(({ name, type }) => ({ name, withTimezone: type.includes('with time zone') }));
    const owns = ownership(config, orgScoped);
    if (columns.length > 0 && owns) tables.push({ name: config.name, columns, owns });
  }
  return tables;
}

let resolvedTables: readonly BackdateTable[] | undefined;

/**
 * Cast an instant to a column's own type.
 *
 * @remarks
 * Most Docket timestamps are `timestamp without time zone` holding UTC wall time, and Postgres
 * drops the zone designator when it casts an ISO string to that type. Casting each bound to the
 * column's type keeps the comparison and the arithmetic in the column's own frame.
 */
function instant(value: Date, column: StampColumn): SQL {
  const iso = value.toISOString();
  return column.withTimezone ? sql`${iso}::timestamptz` : sql`${iso}::timestamp`;
}

function inWindow(column: StampColumn, source: TimeWindow): SQL {
  const name = sql.identifier(column.name);
  return sql`(${name} >= ${instant(source.from, column)} AND ${name} <= ${instant(source.to, column)})`;
}

function remap(column: StampColumn, source: TimeWindow, target: TimeWindow, ratio: number): SQL {
  const name = sql.identifier(column.name);
  return sql`${name} = CASE WHEN ${inWindow(column, source)} THEN ${instant(target.from, column)} + (${name} - ${instant(source.from, column)}) * ${ratio}::float8 ELSE ${name} END`;
}

/** The UPDATE that moves one table's workspace rows. */
function updateStatement(
  table: BackdateTable,
  organizationId: string,
  source: TimeWindow,
  target: TimeWindow,
): SQL {
  const span = source.to.getTime() - source.from.getTime();
  const ratio = span > 0 ? (target.to.getTime() - target.from.getTime()) / span : 0;
  const assignments = sql.join(
    table.columns.map((column) => remap(column, source, target, ratio)),
    sql`, `,
  );
  const touched = sql.join(
    table.columns.map((column) => inWindow(column, source)),
    sql` OR `,
  );
  return sql`UPDATE ${sql.identifier(table.name)} SET ${assignments} WHERE (${table.owns(organizationId)}) AND (${touched}) RETURNING 1`;
}

/**
 * The constraint behind a check violation, or null for any other failure.
 *
 * @remarks
 * Some tables refuse every update by design: a published work template version is immutable, and
 * its guard trigger raises a check violation (SQLSTATE 23514) on any change. Those rows are never
 * shown with a date, so the operation leaves them as they are and reports them, while any other
 * failure still aborts the whole call.
 */
function checkViolation(error: unknown): string | null {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const fields = current as Error & { code?: unknown; constraint?: unknown };
    if (fields.code === '23514') {
      return typeof fields.constraint === 'string' ? fields.constraint : 'check_violation';
    }
  }
  return null;
}

/**
 * Map every stamp a workspace's rows received between `source.from` and `source.to` onto the
 * `target` window, in one transaction.
 *
 * @param organizationId - The workspace whose history moves.
 * @param source - The real-time window the stamps were written in.
 * @param target - The demo-time window they should appear in.
 * @returns The windows used, the rows changed in each table, and the tables that refused.
 */
export async function backdateWorkspace(
  organizationId: string,
  source: TimeWindow,
  target: TimeWindow,
): Promise<BackdateResult> {
  resolvedTables ??= backdateTables();
  const tables: Record<string, number> = {};
  const skipped: Record<string, string> = {};
  await db.transaction(async (tx) => {
    for (const table of resolvedTables ?? []) {
      try {
        // A savepoint per table, so a guard that refuses one table leaves the rest of the call.
        const rows = await tx.transaction(async (savepoint) => {
          const result: unknown = await savepoint.execute(
            updateStatement(table, organizationId, source, target),
          );
          return rawResultRowCount(result);
        });
        if (rows > 0) tables[table.name] = rows;
      } catch (error) {
        const constraint = checkViolation(error);
        if (constraint === null) throw error;
        skipped[table.name] = constraint;
      }
    }
  });
  return { source, target, tables, skipped };
}
