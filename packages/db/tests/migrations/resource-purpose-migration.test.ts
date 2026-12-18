import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const migration = readFileSync(
  resolve(import.meta.dirname, '../../drizzle/0206_resource_purpose.sql'),
  'utf8',
);

it('gives existing resources a reference purpose, bounds notes, and retires source details', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE attachment (id text PRIMARY KEY, title text NOT NULL);
      INSERT INTO attachment VALUES ('kept', 'Brief');
      CREATE TABLE context_annotation (id text PRIMARY KEY);
    `);
    // A database that already ran an earlier build of this change replays it without error.
    await db.exec(migration);
    await db.exec(migration);

    const kept = await db.query<{ purpose: string; note: string }>(
      "SELECT purpose, note FROM attachment WHERE id = 'kept'",
    );
    expect(kept.rows).toEqual([{ purpose: 'reference', note: '' }]);
    await db.exec(
      "INSERT INTO attachment (id, title, purpose, note) VALUES ('noted', 'Plan', 'decision', 'Agreed.')",
    );
    await expect(
      db.exec("INSERT INTO attachment (id, title, purpose) VALUES ('bad', 'Plan', 'whim')"),
    ).rejects.toThrow(/attachment_purpose_check/);
    await expect(
      db.exec(
        `INSERT INTO attachment (id, title, note) VALUES ('long', 'Plan', '${'x'.repeat(4001)}')`,
      ),
    ).rejects.toThrow(/attachment_note_check/);
    const retired = await db.query("SELECT to_regclass('public.context_annotation') AS table");
    expect(retired.rows).toEqual([{ table: null }]);
  } finally {
    await db.close();
  }
});
