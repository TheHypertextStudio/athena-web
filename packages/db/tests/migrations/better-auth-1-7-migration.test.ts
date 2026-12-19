import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Migration `0207_better_auth_1_7` carries OAuth clients registered under Better Auth 1.6 forward.
 * The tests execute the shipped `.sql` file again after the migrator applied it, so they also prove
 * the migration can rerun.
 */

/** The `oauth_client` columns the backfill reads and writes. */
interface ClientRow {
  readonly application_type: string | null;
  readonly token_endpoint_auth_method: string | null;
}

/** The 1.6 registration facts a seeded client starts with. */
interface LegacyClient {
  readonly type: string | null;
  readonly public: boolean | null;
  readonly method: string | null;
}

/** A Microsoft account's key and the key its calendar link names. */
interface MicrosoftKeys {
  readonly user_id: string;
  readonly account_id: string;
  readonly external_account_id: string;
}

/** An unsigned JWT with `claims`, shaped like the ID token Microsoft's token endpoint returns. */
function idToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.c2lnbmF0dXJl`;
}

const MIGRATION = resolve(import.meta.dirname, '../../drizzle/0207_better_auth_1_7.sql');

describe('0207 — Better Auth 1.7 client backfill', () => {
  let client!: PGlite;
  let sql!: string;

  beforeAll(async () => {
    sql = await readFile(MIGRATION, 'utf8');
    client = new PGlite('memory://');
    await migrate(drizzle(client), {
      migrationsFolder: resolve(import.meta.dirname, '../../drizzle'),
    });
  });

  afterAll(async () => {
    await client.close();
  });

  async function seed(clientId: string, values: LegacyClient): Promise<void> {
    await client.query(
      `INSERT INTO "oauth_client"
         ("id", "client_id", "redirect_uris", "type", "public", "token_endpoint_auth_method")
       VALUES ($1, $1, ARRAY['https://example.test/cb'], $2, $3, $4)`,
      [clientId, values.type, values.public, values.method],
    );
  }

  async function read(clientId: string): Promise<ClientRow | undefined> {
    const res = await client.query<ClientRow>(
      `SELECT "application_type", "token_endpoint_auth_method"
       FROM "oauth_client" WHERE "client_id" = $1`,
      [clientId],
    );
    return res.rows[0];
  }

  async function linkMicrosoft(userId: string, sub: string, token: string | null): Promise<void> {
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "email_verified")
       VALUES ($1, $1, $1 || '@example.test', true)`,
      [userId],
    );
    await client.query(
      `INSERT INTO "account"
         ("id", "user_id", "provider_id", "account_id", "id_token", "created_at", "updated_at")
       VALUES ($1 || '-account', $1, 'microsoft', $2, $3, now(), now())`,
      [userId, sub, token],
    );
    await client.query(
      `INSERT INTO "calendar_connection" ("id", "user_id", "provider", "external_account_id")
       VALUES ($1 || '-calendar', $1, 'microsoft', $2)`,
      [userId, sub],
    );
  }

  async function microsoftKeys(): Promise<readonly MicrosoftKeys[]> {
    const res = await client.query<MicrosoftKeys>(
      `SELECT a."user_id", a."account_id", c."external_account_id"
       FROM "account" a JOIN "calendar_connection" c ON c."user_id" = a."user_id"
       WHERE a."provider_id" = 'microsoft' ORDER BY a."user_id"`,
    );
    return res.rows;
  }

  it('maps 1.6 client kinds and keeps public clients public across reruns', async () => {
    await seed('native-public', { type: 'native', public: true, method: null });
    await seed('web-confidential', { type: 'web', public: false, method: 'client_secret_post' });
    await seed('agent-based', { type: 'user-agent-based', public: true, method: 'none' });
    await seed('unknown-kind', { type: null, public: null, method: null });

    await client.exec(sql);
    await client.exec(sql);

    expect(await read('native-public')).toEqual({
      application_type: 'native',
      token_endpoint_auth_method: 'none',
    });
    expect(await read('web-confidential')).toEqual({
      application_type: 'web',
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(await read('agent-based')).toEqual({
      application_type: null,
      token_endpoint_auth_method: 'none',
    });
    expect(await read('unknown-kind')).toEqual({
      application_type: null,
      token_endpoint_auth_method: null,
    });
  });

  it('re-keys Microsoft accounts and their calendar links by the ID token oid', async () => {
    const oid = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
    await linkMicrosoft('ms-with-token', 'pairwise-sub-a', idToken({ sub: 'pairwise-sub-a', oid }));
    await linkMicrosoft('ms-no-token', 'pairwise-sub-b', null);
    await linkMicrosoft('ms-bad-token', 'pairwise-sub-c', 'not.a-json.token');

    await client.exec(sql);
    await client.exec(sql);

    expect(await microsoftKeys()).toEqual([
      {
        user_id: 'ms-bad-token',
        account_id: 'pairwise-sub-c',
        external_account_id: 'pairwise-sub-c',
      },
      {
        user_id: 'ms-no-token',
        account_id: 'pairwise-sub-b',
        external_account_id: 'pairwise-sub-b',
      },
      { user_id: 'ms-with-token', account_id: oid, external_account_id: oid },
    ]);
    await expect(
      client.query(`DELETE FROM "account" WHERE "user_id" = 'ms-with-token'`),
    ).resolves.toBeDefined();
    await expect(
      client.query(`SELECT 1 FROM "calendar_connection" WHERE "user_id" = 'ms-with-token'`),
    ).resolves.toMatchObject({ rows: [] });
  });

  it('refuses a second link between the same client and resource', async () => {
    await seed('linked-client', { type: 'web', public: false, method: 'client_secret_basic' });
    await client.query(
      `INSERT INTO "oauth_resource" ("id", "identifier", "name") VALUES ('r1', 'https://r.test', 'R')`,
    );
    const link = `INSERT INTO "oauth_client_resource" ("id", "client_id", "resource_id")
                  VALUES ($1, 'linked-client', 'https://r.test')`;
    await client.query(link, ['link-1']);
    await expect(client.query(link, ['link-2'])).rejects.toThrow(/unique/i);
  });
});
