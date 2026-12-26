/**
 * What a migration does to the data that is already in a database.
 *
 * @remarks
 * `scripts/rehearse-migrations.ts` counts the rows and filled-in values of every table on a copy of
 * production, runs the pending migrations there, and counts again. The difference is what a release
 * would remove or add. It sees values that appear or go away, not a value replaced by another one.
 */

/** Runs one SQL statement and returns its rows. */
export type RunQuery = (statement: string) => Promise<Record<string, unknown>[]>;

/** The rows in one table, and how many of them have a value in each column. */
export interface TableFill {
  readonly rows: number;
  readonly filled: ReadonlyMap<string, number>;
}

/** The fill of every table in the public schema, by table name. */
export type DatabaseFill = ReadonlyMap<string, TableFill>;

function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Count one table's rows and the filled values in each of its columns. */
async function readTableFill(
  run: RunQuery,
  table: string,
  columns: readonly string[],
): Promise<TableFill> {
  // Counted values come back in one array, because a table can have more columns than Postgres
  // allows names for once every alias has to be unique within 63 characters.
  const counts = columns.map((column) => `count(${quoted(column)})::int`).join(', ');
  const [row] = await run(
    `select count(*)::int as rows, array[${counts}]::int[] as filled from public.${quoted(table)}`,
  );
  const filled = row?.['filled'] as number[];
  return {
    rows: row?.['rows'] as number,
    filled: new Map(columns.map((column, index) => [column, filled[index] ?? 0])),
  };
}

/**
 * Count the rows and filled values of every table in the public schema.
 *
 * @param run - Sends one statement to the database being counted.
 */
export async function readDatabaseFill(run: RunQuery): Promise<DatabaseFill> {
  const described = await run(`
    select c.table_name as table_name, c.column_name as column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
    order by c.table_name, c.ordinal_position
  `);
  const columnsByTable = new Map<string, string[]>();
  for (const entry of described) {
    const table = entry['table_name'] as string;
    const columns = columnsByTable.get(table) ?? [];
    columns.push(entry['column_name'] as string);
    columnsByTable.set(table, columns);
  }
  const fill = new Map<string, TableFill>();
  for (const [table, columns] of columnsByTable) {
    fill.set(table, await readTableFill(run, table, columns));
  }
  return fill;
}

function signed(change: number): string {
  return change > 0 ? `+${String(change)}` : String(change);
}

/** Describe what changed in one table that exists on both sides. */
function describeTable(table: string, before: TableFill, after: TableFill): string[] {
  const rowChange = after.rows - before.rows;
  const lines =
    rowChange === 0
      ? []
      : [`${table}: ${signed(rowChange)} rows (${String(before.rows)} to ${String(after.rows)})`];
  for (const [column, count] of before.filled) {
    const now = after.filled.get(column);
    if (now === undefined) {
      lines.push(`${table}.${column}: column removed, it held ${String(count)} values`);
      continue;
    }
    // Values can come and go with their whole row, which is already counted above. Only a change
    // that the added or removed rows can't explain is about the column itself.
    const change = now - count;
    const cleared = Math.min(0, rowChange) - change;
    const filledIn = change - Math.max(0, rowChange);
    if (cleared > 0) lines.push(`${table}.${column}: ${String(cleared)} values cleared`);
    if (filledIn > 0) lines.push(`${table}.${column}: ${String(filledIn)} values filled in`);
  }
  return lines;
}

/**
 * Describe the difference between two counts of the same database, one line for each change.
 *
 * @returns no lines when every row and value that was there is still counted.
 */
export function describeEffects(before: DatabaseFill, after: DatabaseFill): string[] {
  return [...before].flatMap(([table, fill]) => {
    const now = after.get(table);
    return now === undefined
      ? [`${table}: table removed, it held ${String(fill.rows)} rows`]
      : describeTable(table, fill, now);
  });
}
