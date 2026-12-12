/**
 * Passkey sign-up and ATProto DIDs: an account whose identity is a DID already has a way to sign
 * in, so a verified email must not graft a passkey onto it.
 */
import { describe, expect, it } from 'vitest';

process.env['AGENT_MAX_TURNS'] = '8';
process.env['ATHENA_ASYNC_RUNNER_ENABLED'] = 'false';
process.env['LINEAR_AGENT_ENABLED'] = 'false';

const ADDRESS = 'dee@docket.test';
const INTENT = 'signup-intent:did';

/** What the resolver creates a user with. */
interface NewUser {
  readonly name: string;
  readonly email: string;
  readonly emailVerified: boolean;
}

/** The resolver's adapter slice, holding one intent and one existing user. */
function adapterFor(did: string | null) {
  const intents = new Map([
    [
      INTENT,
      {
        value: JSON.stringify({ name: 'Mallory', email: ADDRESS }),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  ]);
  const created: unknown[] = [];
  return {
    created,
    adapter: {
      findVerificationValue: async (id: string) => intents.get(id) ?? null,
      deleteVerificationByIdentifier: async (id: string) => {
        intents.delete(id);
      },
      findUserByEmail: async () => ({ user: { id: 'd-1', name: 'Dee', did }, accounts: [] }),
      countPasskeys: async () => 0,
      createUser: async (data: NewUser) => {
        created.push(data);
        return { id: 'new', name: data.name };
      },
    },
  };
}

describe('resolvePasskeyUser and DID accounts', () => {
  it('refuses to attach a passkey to an account whose identity is an ATProto DID', async () => {
    const { resolvePasskeyUser } = await import('../../src/index');
    const { adapter, created } = adapterFor('did:plc:dee');
    await expect(resolvePasskeyUser(adapter, INTENT)).rejects.toThrow('already exists');
    expect(created).toEqual([]);
  });

  it('still resumes an abandoned sign-up that has no DID and no credential', async () => {
    const { resolvePasskeyUser } = await import('../../src/index');
    const { adapter } = adapterFor(null);
    expect(await resolvePasskeyUser(adapter, INTENT)).toEqual({ id: 'd-1', name: 'Dee' });
  });
});
