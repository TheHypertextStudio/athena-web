import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('adds affiliation and a per-person contact table that rejects duplicate values', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE organization (id text PRIMARY KEY);
      CREATE TABLE actor (id text PRIMARY KEY, organization_id text);
      INSERT INTO organization VALUES ('org');
      INSERT INTO actor VALUES ('sam', 'org');
    `);
    const sql = readFileSync(
      resolve(import.meta.dirname, '../../drizzle/0192_person_contacts.sql'),
      'utf8',
    );
    await db.exec(sql);
    // Re-running is a no-op, so a partially applied deploy can be retried.
    await db.exec(sql);

    await db.exec(`
      UPDATE actor SET affiliation = 'Acme' WHERE id = 'sam';
      INSERT INTO person_contact (id, organization_id, actor_id, kind, value, normalized_value)
      VALUES ('c1', 'org', 'sam', 'email', 'Sam@Example.test', 'sam@example.test');
    `);
    await expect(
      db.exec(`
        INSERT INTO person_contact (id, organization_id, actor_id, kind, value, normalized_value)
        VALUES ('c2', 'org', 'sam', 'email', 'sam@example.test', 'sam@example.test');
      `),
    ).rejects.toThrow();

    const rows = await db.query<{ position: number; created: boolean }>(
      "SELECT position, abs(extract(epoch FROM created_at - now())) < 2 AS created FROM person_contact WHERE id = 'c1'",
    );
    expect(rows.rows).toEqual([{ position: 0, created: true }]);

    await db.exec("DELETE FROM actor WHERE id = 'sam'");
    const left = await db.query('SELECT id FROM person_contact');
    expect(left.rows).toEqual([]);
  } finally {
    await db.close();
  }
});
