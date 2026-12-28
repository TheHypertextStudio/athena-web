/**
 * Test doubles for the ATProto plugin: an in-memory verification adapter and a fake OAuth client
 * that completes the round trip without a network.
 */
import type { IdentityResolver } from '@atproto-labs/identity-resolver';
import { OAuthCallbackError, type OAuthSession } from '@atproto/oauth-client-node';
import { type Mock, vi } from 'vitest';

import type { AtprotoOAuthClientLike } from '../src/plugin';
import type { VerificationAdapter } from '../src/stores';

/** A verification row as the fake adapter keeps it. */
interface Row {
  value: string;
  expiresAt: Date;
}

/** An in-memory stand-in for Better Auth's verification storage. */
export function memoryVerification(): VerificationAdapter & {
  rows: Map<string, Row>;
  consumeVerificationValue(identifier: string): Promise<Row | null>;
} {
  const rows = new Map<string, Row>();
  return {
    rows,
    createVerificationValue(data) {
      rows.set(data.identifier, { value: data.value, expiresAt: data.expiresAt });
      return Promise.resolve(data);
    },
    findVerificationValue(identifier) {
      return Promise.resolve(rows.get(identifier) ?? null);
    },
    deleteVerificationByIdentifier(identifier) {
      rows.delete(identifier);
      return Promise.resolve();
    },
    consumeVerificationValue(identifier) {
      const row = rows.get(identifier) ?? null;
      rows.delete(identifier);
      if (row && row.expiresAt.getTime() <= Date.now()) return Promise.resolve(null);
      return Promise.resolve(row);
    },
  };
}

/** What the fake account server says about the signed-in account. */
export interface FakeAccount {
  did: string;
  handle?: string | null;
  email?: string;
  displayName?: string;
}

/** Token scope payload returned by the fake session spy. */
export interface FakeSessionTokenInfo {
  scope: string;
}

/** The spies behind a fake session, kept apart so tests need not detach its methods. */
export interface FakeSessionMocks {
  readonly fetchHandler: Mock<(path: string) => Promise<Response>>;
  readonly getTokenInfo: Mock<() => Promise<FakeSessionTokenInfo>>;
  readonly signOut: Mock<() => Promise<void>>;
}

/** A fake OAuth session plus its spies. */
export type FakeSession = OAuthSession & { readonly mocks: FakeSessionMocks };

/** Build a fake OAuth session for an account. */
export function fakeSession(account: FakeAccount): FakeSession {
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const mocks: FakeSessionMocks = {
    fetchHandler: vi.fn((path: string) => {
      if (path.startsWith('/xrpc/com.atproto.server.getSession')) {
        return Promise.resolve(
          json({
            did: account.did,
            handle: account.handle ?? 'handle.invalid',
            email: account.email,
          }),
        );
      }
      if (path.startsWith('/xrpc/com.atproto.repo.getRecord')) {
        return Promise.resolve(
          account.displayName === undefined
            ? json({ error: 'RecordNotFound' }, 400)
            : json({ value: { displayName: account.displayName } }),
        );
      }
      return Promise.resolve(json({}, 404));
    }),
    getTokenInfo: vi.fn(() => Promise.resolve({ scope: 'atproto account:email' })),
    signOut: vi.fn(() => Promise.resolve()),
  };
  return { did: account.did, sub: account.did, ...mocks, mocks } as unknown as FakeSession;
}

/** A resolver that verifies the handle a fake account declares. */
export function fakeResolver(accounts: readonly FakeAccount[]): IdentityResolver {
  return {
    resolve: (input: string) => {
      const account = accounts.find((a) => a.did === input || a.handle === input);
      if (!account) return Promise.reject(new Error('not found'));
      return Promise.resolve({
        did: account.did,
        handle: account.handle ?? 'handle.invalid',
        didDoc: {
          id: account.did,
          service: [
            {
              id: '#atproto_pds',
              type: 'AtprotoPersonalDataServer',
              serviceEndpoint: 'https://pds.example',
            },
          ],
        },
      } as never);
    },
  };
}

/** A fake client whose authorize URL carries the state, and whose callback returns it. */
export function fakeClient(accounts: readonly FakeAccount[]): AtprotoOAuthClientLike & {
  sessions: Map<string, FakeSession>;
} {
  const sessions = new Map<string, FakeSession>();
  return {
    sessions,
    jwks: { keys: [{ kty: 'EC', kid: 'test' }] },
    identityResolver: fakeResolver(accounts),
    authorize(input, options) {
      // `https://pds.example` stands for a server: its account picker chooses the first account.
      const account =
        input === 'https://pds.example'
          ? accounts[0]
          : accounts.find((a) => a.handle === input || a.did === input);
      if (!account) return Promise.reject(new Error('unresolvable'));
      const url = new URL('https://pds.example/oauth/authorize');
      url.searchParams.set('did', account.did);
      url.searchParams.set('state', options?.state ?? '');
      if (options?.prompt) url.searchParams.set('prompt', options.prompt);
      return Promise.resolve(url);
    },
    callback(params) {
      if (params.get('error')) {
        return Promise.reject(
          new OAuthCallbackError(params, 'denied', params.get('state') ?? undefined),
        );
      }
      const account = accounts.find((a) => a.did === params.get('did'));
      if (!account) return Promise.reject(new Error('unknown code'));
      const session = fakeSession(account);
      sessions.set(account.did, session);
      return Promise.resolve({ session, state: params.get('state') });
    },
  };
}
