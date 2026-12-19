import { randomBytes } from 'node:crypto';

import type * as Db from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { env } from '../../src/env';
import { CredentialReauthRequiredError } from '../../src/error';
import {
  auditSealedCredentials,
  markIntegrationCredentialNeedsReauth,
  unsealIntegrationCredential,
  unsealPersonalMcpCredential,
} from '../../src/lib/credential-recovery';
import { sealCredential } from '../../src/lib/credentials';
import { getMigratedDb } from '../support/db';

/** The writable view of the env key these tests rotate. */
const keyEnv = env as { CREDENTIALS_ENCRYPTION_KEY?: string | undefined };

/** A fresh 32-byte AES key in the base64 form the env expects. */
function freshKey(): string {
  return randomBytes(32).toString('base64');
}

/** Who a seeded integration was created by. */
type Creator = 'person' | 'agent' | 'nobody';

/** A seeded integration and the people around it. */
interface SeededIntegration {
  readonly orgId: string;
  readonly integrationId: string;
  readonly ownerUserId: string;
}

let schema!: typeof Db;
let originalKey: string | undefined;

beforeAll(async () => {
  schema = await getMigratedDb();
});

beforeEach(() => {
  originalKey = keyEnv.CREDENTIALS_ENCRYPTION_KEY;
  keyEnv.CREDENTIALS_ENCRYPTION_KEY = freshKey();
});

afterEach(() => {
  keyEnv.CREDENTIALS_ENCRYPTION_KEY = originalKey;
});

/** Seed a user, an organization, and a connected integration holding `ciphertext`. */
async function seedIntegration(
  ciphertext: string,
  createdBy: Creator = 'person',
): Promise<SeededIntegration> {
  const slug = `cr-${Math.random().toString(36).slice(2, 10)}`;
  const [user] = await schema.db
    .insert(schema.user)
    .values({ name: slug, email: `${slug}@example.test`, emailVerified: true })
    .returning({ id: schema.user.id });
  const [org] = await schema.db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  const [creator] = await schema.db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: createdBy === 'agent' ? 'agent' : 'human',
      displayName: slug,
      userId: createdBy === 'person' ? assertDefined(user).id : null,
    })
    .returning({ id: schema.actor.id });
  const [row] = await schema.db
    .insert(schema.integration)
    .values({
      organizationId: orgId,
      provider: 'linear',
      pattern: 'connector',
      roles: [],
      status: 'connected',
      createdBy: createdBy === 'nobody' ? null : assertDefined(creator).id,
    })
    .returning({ id: schema.integration.id });
  const integrationId = assertDefined(row).id;
  await schema.db
    .insert(schema.integrationCredential)
    .values({ organizationId: orgId, integrationId, ciphertext });
  return { orgId, integrationId, ownerUserId: assertDefined(user).id };
}

/** The integration's status and error kind after recovery ran. */
async function integrationState(integrationId: string) {
  const [row] = await schema.db
    .select({ status: schema.integration.status, kind: schema.integration.lastErrorKind })
    .from(schema.integration)
    .where(eq(schema.integration.id, integrationId));
  return row;
}

/** How many reconnect notifications the user has. */
async function reauthNotices(userId: string): Promise<number> {
  const rows = await schema.db
    .select({ type: schema.notification.type })
    .from(schema.notification)
    .where(eq(schema.notification.userId, userId));
  return rows.filter((row) => row.type === 'connector_needs_reauth').length;
}

/** Seal under a key that is then rotated away, so the envelope no longer authenticates. */
function sealUnderRetiredKey(plaintext: string): string {
  const envelope = sealCredential(plaintext);
  keyEnv.CREDENTIALS_ENCRYPTION_KEY = freshKey();
  return envelope;
}

describe('markIntegrationCredentialNeedsReauth', () => {
  it('moves a connected integration to an auth error and tells the person who connected it', async () => {
    const seeded = await seedIntegration(sealCredential('token'));

    await expect(markIntegrationCredentialNeedsReauth(seeded.integrationId)).resolves.toBe(true);

    expect(await integrationState(seeded.integrationId)).toEqual({ status: 'error', kind: 'auth' });
    expect(await reauthNotices(seeded.ownerUserId)).toBe(1);
  });

  it('leaves an integration that is no longer connected alone', async () => {
    const seeded = await seedIntegration(sealCredential('token'));
    await markIntegrationCredentialNeedsReauth(seeded.integrationId);

    await expect(markIntegrationCredentialNeedsReauth(seeded.integrationId)).resolves.toBe(false);
    expect(await reauthNotices(seeded.ownerUserId)).toBe(1);
  });

  it('flags an integration without a creator and notifies nobody', async () => {
    const seeded = await seedIntegration(sealCredential('token'), 'nobody');

    await expect(markIntegrationCredentialNeedsReauth(seeded.integrationId)).resolves.toBe(true);
    expect(await reauthNotices(seeded.ownerUserId)).toBe(0);
  });

  it('flags an integration an agent connected and notifies nobody', async () => {
    const seeded = await seedIntegration(sealCredential('token'), 'agent');

    await expect(markIntegrationCredentialNeedsReauth(seeded.integrationId)).resolves.toBe(true);
    expect(await integrationState(seeded.integrationId)).toEqual({ status: 'error', kind: 'auth' });
    expect(await reauthNotices(seeded.ownerUserId)).toBe(0);
  });
});

describe('unsealIntegrationCredential', () => {
  it('returns the secret while the key still opens it', async () => {
    const seeded = await seedIntegration(sealCredential('live-token'));

    await expect(
      unsealIntegrationCredential(seeded.integrationId, sealCredential('live-token')),
    ).resolves.toBe('live-token');
    expect(await integrationState(seeded.integrationId)).toEqual({
      status: 'connected',
      kind: null,
    });
  });

  it('asks for reconnection when the key was rotated away', async () => {
    const envelope = sealUnderRetiredKey('stale-token');
    const seeded = await seedIntegration(envelope);

    await expect(
      unsealIntegrationCredential(seeded.integrationId, envelope),
    ).rejects.toBeInstanceOf(CredentialReauthRequiredError);
    expect(await integrationState(seeded.integrationId)).toEqual({ status: 'error', kind: 'auth' });
  });

  it('passes a malformed envelope through without demoting the integration', async () => {
    const seeded = await seedIntegration(sealCredential('token'));

    await expect(
      unsealIntegrationCredential(seeded.integrationId, 'not-an-envelope'),
    ).rejects.toThrow();
    expect(await integrationState(seeded.integrationId)).toEqual({
      status: 'connected',
      kind: null,
    });
  });
});

describe('unsealPersonalMcpCredential', () => {
  /** Seed a connected personal MCP connection and return its id. */
  async function seedConnection(): Promise<string> {
    const slug = `pmc-${Math.random().toString(36).slice(2, 10)}`;
    const [user] = await schema.db
      .insert(schema.user)
      .values({ name: slug, email: `${slug}@example.test`, emailVerified: true })
      .returning({ id: schema.user.id });
    const [row] = await schema.db
      .insert(schema.personalMcpConnection)
      .values({
        ownerUserId: assertDefined(user).id,
        name: slug,
        alias: slug,
        url: `https://${slug}.example.test/mcp`,
        authMode: 'bearer',
        status: 'connected',
      })
      .returning({ id: schema.personalMcpConnection.id });
    return assertDefined(row).id;
  }

  /** The connection's status after recovery ran. */
  async function connectionStatus(id: string) {
    const [row] = await schema.db
      .select({ status: schema.personalMcpConnection.status })
      .from(schema.personalMcpConnection)
      .where(eq(schema.personalMcpConnection.id, id));
    return row?.status;
  }

  it('has nothing to open for a connection without a stored secret', async () => {
    await expect(unsealPersonalMcpCredential('any', undefined)).resolves.toBeUndefined();
  });

  it('returns the secret while the key still opens it', async () => {
    const id = await seedConnection();

    await expect(unsealPersonalMcpCredential(id, sealCredential('bearer'))).resolves.toBe('bearer');
    expect(await connectionStatus(id)).toBe('connected');
  });

  it('marks the connection broken when the key was rotated away', async () => {
    const id = await seedConnection();
    const envelope = sealUnderRetiredKey('bearer');

    await expect(unsealPersonalMcpCredential(id, envelope)).rejects.toBeInstanceOf(
      CredentialReauthRequiredError,
    );
    expect(await connectionStatus(id)).toBe('error');
  });

  it('passes a malformed envelope through without demoting the connection', async () => {
    const id = await seedConnection();

    await expect(unsealPersonalMcpCredential(id, 'not-an-envelope')).rejects.toThrow();
    expect(await connectionStatus(id)).toBe('connected');
  });
});

describe('auditSealedCredentials', () => {
  it('does nothing when no encryption key is configured', async () => {
    keyEnv.CREDENTIALS_ENCRYPTION_KEY = undefined;

    await expect(auditSealedCredentials()).resolves.toBe(0);
  });

  it('flags only the connected integrations whose credential the active key cannot open', async () => {
    const stale = await seedIntegration(sealUnderRetiredKey('stale'));
    const live = await seedIntegration(sealCredential('live'));
    const malformed = await seedIntegration('not-an-envelope');

    expect(await auditSealedCredentials()).toBeGreaterThanOrEqual(1);

    expect(await integrationState(stale.integrationId)).toEqual({ status: 'error', kind: 'auth' });
    expect(await integrationState(live.integrationId)).toEqual({ status: 'connected', kind: null });
    expect(await integrationState(malformed.integrationId)).toEqual({
      status: 'connected',
      kind: null,
    });
  });
});
