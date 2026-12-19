import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

/** Each column 0208 converts, keyed by its table. */
const CONVERTED: readonly (readonly [table: string, column: string])[] = [
  ['two_factor', 'locked_until'],
  ['oauth_refresh_token', 'rotated_at'],
  ['oauth_refresh_token', 'rotation_replay_expires_at'],
  ['oauth_access_token', 'revoked'],
  ['oauth_resource', 'created_at'],
  ['oauth_resource', 'updated_at'],
  ['oauth_client_resource', 'created_at'],
  ['oauth_client_assertion', 'expires_at'],
];

/** One converted value read back as an ISO instant, or null when the row held none. */
interface ConvertedValue {
  readonly column: string;
  readonly value: string | null;
}

it('keeps the Better Auth 1.7 times as the UTC instants they were written as, outside UTC', async () => {
  const db = new PGlite();
  try {
    const tables = [...new Set(CONVERTED.map(([table]) => table))];
    for (const table of tables) {
      const columns = CONVERTED.filter(([owner]) => owner === table)
        .map(([, column]) => `"${column}" timestamp`)
        .join(', ');
      await db.exec(`CREATE TABLE "${table}" (id text PRIMARY KEY, ${columns})`);
      const names = CONVERTED.filter(([owner]) => owner === table).map(([, column]) => column);
      await db.exec(
        `INSERT INTO "${table}" (id, ${names.map((n) => `"${n}"`).join(', ')})
         VALUES ('written', ${names.map(() => `'2026-12-18 23:15:00'`).join(', ')}),
                ('empty', ${names.map(() => 'NULL').join(', ')})`,
      );
    }
    await db.exec(`SET TIME ZONE 'America/Los_Angeles'`);

    await db.exec(
      readFileSync(
        resolve(import.meta.dirname, '../../drizzle/0208_better_auth_instant_timestamps.sql'),
        'utf8',
      ),
    );

    const values: ConvertedValue[] = [];
    for (const [table, column] of CONVERTED) {
      const rows = await db.query<{ id: string; value: Date | null }>(
        `SELECT id, "${column}" AS value FROM "${table}" ORDER BY id`,
      );
      for (const row of rows.rows) {
        values.push({
          column: `${table}.${column}.${row.id}`,
          value: row.value?.toISOString() ?? null,
        });
      }
    }
    expect(values).toEqual(
      CONVERTED.flatMap(([table, column]) => [
        { column: `${table}.${column}.empty`, value: null },
        { column: `${table}.${column}.written`, value: '2026-12-18T23:15:00.000Z' },
      ]),
    );

    const types = await db.query<{ data_type: string }>(
      `SELECT DISTINCT data_type FROM information_schema.columns
       WHERE table_name = ANY($1) AND column_name <> 'id'`,
      [tables],
    );
    expect(types.rows).toEqual([{ data_type: 'timestamp with time zone' }]);
  } finally {
    await db.close();
  }
});
