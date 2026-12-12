import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Migrations `0198_atproto_username` and `0200_atproto_did_identity`: the ATProto DID moves from a
 * linked-login row onto the account itself.
 *
 * @remarks
 * The database is migrated through 0199 first, so the test can link DIDs the old way and check that
 * 0200 carries each one onto its user, then enforces one DID per account from there on.
 */
describe('0200 — the DID is the account identity', () => {
  const migrationsFolder = resolve(import.meta.dirname, '../../drizzle');
  const files = readdirSync(migrationsFolder)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const split = files.findIndex((file) => file.startsWith('0200_'));
  let client!: PGlite;

  /** Run a slice of the shipped migrations, in order. */
  async function run(slice: readonly string[]): Promise<void> {
    for (const file of slice)
      await client.exec(readFileSync(resolve(migrationsFolder, file), 'utf8'));
  }

  beforeAll(async () => {
    client = new PGlite('memory://');
    await run(files.slice(0, split));
    for (const id of ['u1', 'u2', 'u3']) {
      await client.query(
        `INSERT INTO "user" ("id", "name", "email", "email_verified") VALUES ($1, $1, $1 || '@example.test', true)`,
        [id],
      );
    }
    await client.exec(`
      INSERT INTO "account" ("id", "user_id", "provider_id", "account_id") VALUES
        ('a1', 'u1', 'atproto', 'did:plc:one'),
        ('a2', 'u2', 'google', 'g-2');
      INSERT INTO "atproto_handle" ("did", "handle", "verified_at") VALUES ('did:plc:one', 'one.test', now());
    `);
    await run(files.slice(split));
  });

  afterAll(async () => {
    await client.close();
  });

  it('moves each linked DID onto its account and drops the linked-login row', async () => {
    const users = await client.query<{ id: string; did: string | null }>(
      `SELECT "id", "did" FROM "user" ORDER BY "id"`,
    );
    expect(users.rows).toEqual([
      { id: 'u1', did: 'did:plc:one' },
      { id: 'u2', did: null },
      { id: 'u3', did: null },
    ]);
    const accounts = await client.query<{ id: string }>(`SELECT "id" FROM "account" ORDER BY "id"`);
    expect(accounts.rows).toEqual([{ id: 'a2' }]);
  });

  it('gives a DID to one account only', async () => {
    await expect(
      client.query(`UPDATE "user" SET "did" = 'did:plc:one' WHERE "id" = 'u2'`),
    ).rejects.toThrow(/user_did_uq/);
  });

  it('lets any number of accounts have no DID', async () => {
    await client.query(`UPDATE "user" SET "did" = NULL WHERE "id" = 'u3'`);
    const none = await client.query<{ count: number }>(
      `SELECT count(*)::int AS "count" FROM "user" WHERE "did" IS NULL`,
    );
    expect(none.rows[0]?.count).toBe(2);
  });

  it('caches a server beside each handle', async () => {
    await client.query(
      `UPDATE "atproto_handle" SET "server" = 'pds.example.org' WHERE "did" = 'did:plc:one'`,
    );
    const rows = await client.query<{ handle: string | null; server: string | null }>(
      `SELECT "handle", "server" FROM "atproto_handle"`,
    );
    expect(rows.rows).toEqual([{ handle: 'one.test', server: 'pds.example.org' }]);
  });
});
