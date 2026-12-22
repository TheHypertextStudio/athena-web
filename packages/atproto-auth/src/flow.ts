/**
 * `@docket/atproto-auth` — the pieces every endpoint shares: the plugin's public constants, the
 * state carried through the round trip, and the runtime built from the plugin's options.
 */
import type { IdentityResolver } from '@atproto-labs/identity-resolver';
import type { OAuthSession } from '@atproto/oauth-client-node';
import type { GenericEndpointContext } from 'better-auth';
import { APIError } from 'better-auth/api';
import * as z from 'zod';

import { type AtprotoClientIdentity, createAtprotoClient, DEFAULT_SCOPE } from './client';
import { type AtprotoClientStores, createClientStores, type VerificationAdapter } from './stores';

/** Error codes the plugin appends to an error redirect as `?error=`. */
export const ATPROTO_ERROR_CODES = {
  /** The person declined on their server's consent screen. */
  denied: 'atproto_denied',
  /** The round trip failed: expired state, network failure or an invalid response. */
  failed: 'atproto_failed',
  /** The DID is another account's identity. */
  accountInUse: 'atproto_account_in_use',
  /** The account already has a different DID, which is never replaced. */
  identitySet: 'atproto_identity_set',
  /** The signed-in person changed between starting and finishing a link. */
  sessionChanged: 'atproto_session_changed',
  /** No account has this DID and the app has no sign-up page. */
  notLinked: 'atproto_account_not_linked',
  /** A confirmation came back from an ATProto account other than the signed-in person's own. */
  wrongAccount: 'atproto_wrong_account',
} as const;

/** Options passed to {@link AtprotoOAuthClientLike.authorize}. */
export interface AuthorizeOptions {
  readonly state?: string;
  readonly scope?: string;
  /** `login` asks the server to authenticate the person again, even if it remembers them. */
  readonly prompt?: 'login';
}

/** What {@link AtprotoOAuthClientLike.callback} resolves to. */
export interface CallbackResult {
  readonly session: OAuthSession;
  readonly state: string | null;
}

/** The minimum an OAuth client must offer the plugin. Tests pass a fake. */
export interface AtprotoOAuthClientLike {
  authorize(input: string, options?: AuthorizeOptions): Promise<URL>;
  callback(params: URLSearchParams): Promise<CallbackResult>;
  readonly identityResolver: IdentityResolver;
  readonly jwks: Readonly<Record<string, unknown>>;
}

/** Plugin options. */
export interface AtprotoAuthOptions {
  /** How the app presents itself to ATProto servers. */
  readonly client: AtprotoClientIdentity;
  /** The client's private ES256 key as a JWK JSON string, including a `kid`. */
  readonly privateJwk: string;
  /** Where a sign-in lands when the caller names no destination. Defaults to `/`. */
  readonly defaultCallbackURL?: string;
  /** Where failures land when the caller names none. Defaults to `/sign-in`. */
  readonly defaultErrorCallbackURL?: string;
  /**
   * The app's sign-up page, where a DID that no account has is sent. The page reads
   * `GET /atproto/pending` to prefill its form and finishes with `POST /atproto/sign-up`. Without
   * it, an unknown DID fails with {@link ATPROTO_ERROR_CODES.notLinked}.
   */
  readonly signUpURL?: string;
  /**
   * Let a DID that no account has create one (`POST /atproto/sign-up`, mounted only when true).
   * The account starts without an email; see `noEmailAddress`.
   */
  readonly allowSignUp?: boolean;
  /** Replace the real client. For tests only. */
  readonly createClient?: (stores: AtprotoClientStores) => Promise<AtprotoOAuthClientLike>;
}

/** The return-to data carried through the authorization round trip. */
export const FlowState = z.object({
  intent: z.enum(['sign-in', 'link', 'confirm']),
  callbackURL: z.string(),
  errorCallbackURL: z.string(),
  userId: z.string().optional(),
});
/** Parsed round-trip state. */
export type FlowState = z.infer<typeof FlowState>;

/** Parse the round-trip state, or `null` when it is missing or malformed. */
export function parseFlowState(raw: string | null | undefined): FlowState | null {
  if (!raw) return null;
  try {
    const parsed = FlowState.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Append `error=<code>` to an absolute or relative URL. */
export function withErrorCode(target: string, code: string): string {
  return withQueryValue(target, 'error', code);
}

/** Append `callbackURL=<url>` to an absolute or relative URL, so the page it names can return. */
export function withCallbackURL(target: string, callbackURL: string): string {
  return withQueryValue(target, 'callbackURL', callbackURL);
}

/** Set one query value on an absolute or relative URL, keeping it absolute or relative. */
function withQueryValue(target: string, name: string, value: string): string {
  const url = new URL(target, 'https://placeholder.invalid');
  url.searchParams.set(name, value);
  return url.origin === 'https://placeholder.invalid'
    ? `${url.pathname}${url.search}${url.hash}`
    : url.toString();
}

/**
 * Normalize what a person typed into a handle, DID or server URL.
 *
 * @remarks
 * People paste `@alice.bsky.social` from profiles and type capitals on phones. A DID or an `https`
 * server URL passes through unchanged so a person whose server offers its own account picker can
 * start there.
 */
export function normalizeAccountInput(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('did:') || trimmed.startsWith('https://')) return trimmed;
  return trimmed.replace(/^@/, '').toLowerCase();
}

/**
 * The server origin a bare host could also mean, tried when it does not resolve as a handle.
 *
 * @remarks
 * People type `bsky.social` or `pds.example.org` into the same field as their handle. A value that
 * names an account unambiguously (a DID, an `https://` URL, or an `@handle`) has no fallback.
 *
 * @param input - What the person typed.
 * @returns `https://<host>`, or `null` when the input is not a bare host name.
 */
export function serverAddressFallback(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(trimmed)) return null;
  return `https://${trimmed}`;
}

/** The Better Auth database adapter the endpoints use. */
export type InternalAdapter = GenericEndpointContext['context']['internalAdapter'];

/** Settings shared by every endpoint, resolved once from {@link AtprotoAuthOptions}. */
export interface PluginRuntime {
  readonly options: AtprotoAuthOptions;
  readonly defaultCallbackURL: string;
  readonly defaultErrorCallbackURL: string;
  /** Build the client for this request, bound to its database adapter. */
  clientFor(adapter: VerificationAdapter, secret: string): Promise<AtprotoOAuthClientLike>;
  /**
   * Start an authorization and return the server's URL. `prompt: 'login'` makes the server
   * authenticate the person again (used to confirm a sensitive action).
   */
  startAuthorization(
    client: AtprotoOAuthClientLike,
    handle: string,
    state: FlowState,
    prompt?: 'login',
  ): Promise<string>;
}

/**
 * Resolve the plugin's options into the runtime its endpoints share.
 *
 * @param options - The plugin options.
 * @returns The shared runtime.
 */
export function createRuntime(options: AtprotoAuthOptions): PluginRuntime {
  const scope = options.client.scope ?? DEFAULT_SCOPE;
  return {
    options,
    defaultCallbackURL: options.defaultCallbackURL ?? '/',
    defaultErrorCallbackURL: options.defaultErrorCallbackURL ?? '/sign-in',
    clientFor(adapter, secret) {
      const stores = createClientStores(adapter, secret);
      return options.createClient
        ? options.createClient(stores)
        : createAtprotoClient({ identity: options.client, privateJwk: options.privateJwk, stores });
    },
    async startAuthorization(client, handle, state, prompt) {
      const options: AuthorizeOptions = {
        state: JSON.stringify(state),
        scope,
        ...(prompt ? { prompt } : {}),
      };
      const fallback = serverAddressFallback(handle);
      try {
        return (await client.authorize(normalizeAccountInput(handle), options)).toString();
      } catch {
        // One field takes a handle or a server: `bsky.social` that is no handle is a server.
        if (fallback) {
          try {
            return (await client.authorize(fallback, options)).toString();
          } catch {
            // Fall through to the not-found error below.
          }
        }
        throw new APIError('BAD_REQUEST', {
          code: 'ATPROTO_ACCOUNT_NOT_FOUND',
          message: 'That handle could not be reached.',
        });
      }
    },
  };
}

/** Checks whether a URL is one Better Auth trusts. */
export type TrustCheck = (url: string, settings?: { allowRelativePaths: boolean }) => boolean;

/** Accept only same-site relative paths or trusted origins as return targets. */
export function safeTarget(
  isTrusted: TrustCheck,
  candidate: string | undefined,
  fallback: string,
): string {
  if (!candidate) return fallback;
  if (candidate.startsWith('//')) return fallback;
  return isTrusted(candidate, { allowRelativePaths: true }) ? candidate : fallback;
}
