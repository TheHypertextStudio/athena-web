import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Migration `0198_atproto_username`: one ATProto account per person, one person per DID.
 *
 * @remarks
 * The handle of a person's ATProto account is their Docket username, so it must be unambiguous.
 * These tests run the shipped migrations and check the rules the database now enforces.
 */
describe('0198 — ATProto usernames', () => {
  let client!: PGlite;

  beforeAll(async () => {
    client = new PGlite('memory://');
    await migrate(drizzle(client), {
      migrationsFolder: resolve(import.meta.dirname, '../../drizzle'),
    });
    for (const id of ['u1', 'u2']) {
      await client.query(
        `INSERT INTO "user" ("id", "name", "email", "email_verified") VALUES ($1, $1, $1 || '@example.test', true)`,
        [id],
      );
    }
  });

  afterAll(async () => {
    await client.close();
  });

  async function link(id: string, userId: string, providerId: string, accountId: string) {
    await client.query(
      `INSERT INTO "account" ("id", "user_id", "provider_id", "account_id") VALUES ($1, $2, $3, $4)`,
      [id, userId, providerId, accountId],
    );
  }

  it('allows one ATProto account per person', async () => {
    await link('a1', 'u1', 'atproto', 'did:plc:one');
    await expect(link('a2', 'u1', 'atproto', 'did:plc:two')).rejects.toThrow(
      /account_atproto_user_uq/,
    );
  });

  it('gives a DID to one person only', async () => {
    await expect(link('a3', 'u2', 'atproto', 'did:plc:one')).rejects.toThrow(
      /account_atproto_did_uq/,
    );
  });

  it('leaves other providers unrestricted', async () => {
    await link('g1', 'u1', 'google', 'g-1');
    await link('g2', 'u1', 'google', 'g-2');
    await link('g3', 'u2', 'github', 'shared-id');
    await link('g4', 'u1', 'github', 'shared-id');
  });

  it('caches a handle, or its absence, per DID', async () => {
    await client.query(
      `INSERT INTO "atproto_handle" ("did", "handle", "verified_at") VALUES ('did:plc:one', 'one.test', now()), ('did:plc:none', NULL, now())`,
    );
    const rows = await client.query<{ did: string; handle: string | null }>(
      `SELECT "did", "handle" FROM "atproto_handle" ORDER BY "did"`,
    );
    expect(rows.rows).toEqual([
      { did: 'did:plc:none', handle: null },
      { did: 'did:plc:one', handle: 'one.test' },
    ]);
  });
});
