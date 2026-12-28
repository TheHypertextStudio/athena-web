/**
 * `domain packages` — the public, unauthenticated client-config DTO.
 *
 * @remarks
 * The web app reads its runtime configuration from `GET /v1/config` instead of mirroring server
 * setup into a parallel set of build-time `NEXT_PUBLIC_*` flags. Everything here is **derived from
 * the real server credentials** — a provider/connector is listed iff its credentials are actually
 * configured — so availability can never drift from setup (no `NEXT_PUBLIC_OAUTH_GOOGLE`-style
 * mirror flag to forget). Contains nothing secret: it is the same truth the sign-in page already
 * needs to decide which buttons to show.
 */
import { z } from 'zod';

import { IdentityProvider } from './identity';

/**
 * A social provider the sign-in / connect screens can offer.
 *
 * @remarks
 * A superset of {@link IdentityProvider}: it adds `apple` and `microsoft`, which are
 * **sign-in-only** providers (they link no connector identity, so they are not `IdentityProvider`s)
 * but must still be reported so the sign-in page can render their buttons. Mirrors `@docket/auth`'s
 * `configuredSocialProviders`.
 */
export const SignInProvider = z
  .enum([...IdentityProvider.options, 'atproto', 'apple', 'microsoft'])
  .describe(
    'A provider the sign-in/connect UI can offer: the linkable identities, `atproto` (an ATProto DID, which becomes the account identity), `apple`, and `microsoft`.',
  );
/** Sign-in-provider value. */
export type SignInProvider = z.infer<typeof SignInProvider>;

/**
 * The public client configuration derived from the server's real environment.
 *
 * @remarks
 * `oauthProviders` are the social providers a user can link/sign in with (their OAuth client
 * id + secret are configured); `connectors` are the connector keys those grants unlock (e.g. a
 * configured Google grant unlocks `gmail`/`calendar`/`gtasks`). `mcpUrl` is the MCP
 * server URL to show in the Authorized-apps setup guide, or null when not configured (the client
 * then derives it from its own origin).
 */
export const PublicConfigOut = z
  .object({
    /** The deployment mode — only `local` enables the mock-everything affordances. */
    appMode: z
      .enum(['local', 'test', 'staging', 'production'])
      .describe(
        'The deployment mode the API is running in. `local` enables mock-everything affordances (stub OAuth, fixtures); `test` is the CI/test profile; `staging` uses real OAuth and model providers with separate data; `production` is the live deployment. The web client branches dev-only UI on this.',
      )
      .meta({ example: 'production' }),
    /** The social providers whose OAuth credentials are configured server-side. */
    oauthProviders: z
      .array(SignInProvider)
      .describe(
        'The providers a user can sign in with / link an identity from, derived from real server credentials: a provider appears here iff its credentials are configured (for `atproto`, a client signing key and an https auth URL). The sign-in page renders exactly these buttons. One of `google` | `github` | `linear` | `notion` | `atproto` | `apple` | `microsoft` (apple and microsoft are sign-in only, not linkable identities; `atproto` is the account identity itself, not a linked one).',
      )
      .meta({ example: ['google', 'github'] }),
    /** Native Apple app identifier accepted by the auth server, or null when unavailable. */
    appleAppClientId: z
      .string()
      .nullable()
      .describe(
        'The native Apple app identifier accepted as a Sign in with Apple ID-token audience, or null when native Apple sign-in is unavailable.',
      ),
    /** WebAuthn relying-party identifier used by native passkey clients. */
    passkeyRpId: z
      .string()
      .nullable()
      .describe('The WebAuthn relying-party identifier, or null when passkeys are unavailable.'),
    /** Previous WebAuthn RP exposed only while native passkey migration is available. */
    legacyPasskeyRpId: z
      .string()
      .nullable()
      .describe(
        'The previous WebAuthn relying-party identifier accepted by the temporary native migration ceremony, or null when migration is unavailable.',
      ),
    /** Whether Google sign-in/linking is open beyond the production test-user allowlist. */
    googleOAuthPublic: z
      .boolean()
      .optional()
      .describe('False while Google OAuth is staged for designated test users only.'),
    /** Google OAuth web client ID used as Android's server client ID when Google is offerable. */
    googleServerClientId: z
      .string()
      .nullable()
      .describe(
        'The Google OAuth web client ID Android supplies to Google Identity Services, or null when Google is unconfigured or not publicly offerable.',
      ),
    /** Whether the operator console offers Google Workspace sign-in. */
    adminGoogleSso: z
      .boolean()
      .optional()
      .describe(
        'Whether the operator console offers Google Workspace sign-in alongside its passkey flow. False keeps the console passkey-only.',
      ),
    /** Browser-safe Stripe publishable key, or null while billing is not configured. */
    stripePublishableKey: z
      .string()
      .nullable()
      .optional()
      .describe('Stripe publishable key supplied at runtime; never a Stripe secret key.'),
    /** The connector keys unlocked by the configured providers (e.g. `gtasks`, `github`). */
    connectors: z
      .array(z.string())
      .describe(
        'The connector keys unlocked by the configured providers — the data sources an org can sync. A configured Google grant unlocks `gmail`/`calendar`/`gtasks`; GitHub unlocks `github`; Linear unlocks `linear`. Empty when no providers are configured.',
      )
      .meta({ example: ['gmail', 'calendar', 'gtasks', 'github'] }),
    /** The MCP server URL, or null when not configured. */
    mcpUrl: z
      .string()
      .nullable()
      .describe(
        'The Model Context Protocol server URL to show in the Authorized-apps setup guide, or null when `MCP_RESOURCE_URL` is unset (the client then derives it from its own origin). Absolute URL when present.',
      )
      .meta({ example: 'https://api.docket.example/mcp' }),
  })
  .meta({
    id: 'PublicConfigOut',
    description: "The web client's runtime configuration, derived from real server credentials.",
  });
/** Public client-config value. */
export type PublicConfigOut = z.infer<typeof PublicConfigOut>;
