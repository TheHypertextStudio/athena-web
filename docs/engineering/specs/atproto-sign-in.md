# Sign in with Bluesky (ATProto)

> **Status**: Current as of 2026-12-12
> **Owner**: auth
> **Packages**: `@docket/atproto-auth` (protocol, studio-portable), `@docket/auth` (Docket policy)

People can sign in to Docket with a Bluesky account, or any other ATProto account, and link one from
**Settings → Connected accounts**. This is sign-in only. Docket reads who the person is, then revokes
the ATProto session at once. It keeps no token that can read or write the person's repository.

## 1. What a person sees

| Where                  | What happens                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/sign-in`, `/sign-up` | **Continue with Bluesky** opens a handle field in place. Continue sends the browser to the person's own server to approve Docket.                                  |
| Returning, linked      | A normal Docket session starts and the browser lands on the requested page (default `/open`).                                                                      |
| Returning, not linked  | The browser goes to `/sign-up?with=atproto`. Name and email are prefilled from the account. The person still verifies the email and creates a passkey.             |
| After sign-up          | The new account is linked to the Bluesky account. Next time, either the passkey or Bluesky signs them in.                                                          |
| Connected accounts     | **Bluesky → Add account** asks for a handle and links it to the signed-in person. Linked accounts show the current handle. Remove works like every other provider. |

Failed round trips come back as `?error=atproto_*` and show application-owned copy next to the
control that started them (`apps/web/src/lib/atproto-sign-in.ts`).

## 2. Protocol choices

- **Confidential client.** Docket authenticates to ATProto servers with `private_key_jwt` and an
  ES256 key (`ATPROTO_OAUTH_PRIVATE_JWK`). The client metadata URL is the `client_id`:
  `${BETTER_AUTH_URL}/api/auth/atproto/client-metadata.json`. The public key is served at
  `/api/auth/atproto/jwks.json`. Both are cached for ten minutes.
- **Scopes.** `atproto account:email`. The email is a hint for the sign-up form only.
- **DPoP and PAR** are handled by `@atproto/oauth-client-node`.
- **Storage.** OAuth state, token sessions and parked identities live in Better Auth's existing
  `verification` table, encrypted with the auth secret, each with a short TTL. There is no
  migration. A linked identity is an `account` row with `providerId = 'atproto'` and
  `accountId = <DID>`, and no tokens.
- **Handles are not stored.** They can change at any time. The identities API resolves each DID to
  its handle when it lists accounts, and shows a handle only when it verifies in both directions.

## 3. Trust rules

These are the decisions that keep a third-party server from controlling Docket accounts.

1. **An ATProto server never creates a Docket account.** Accounts are created only by verifying an
   email and enrolling a passkey. An unknown DID is parked and sent to sign-up.
2. **The reported email is never trusted.** A self-hosted server can claim any address. It is never
   used to find or link an existing account, and sign-up verifies it like any typed email.
3. **A parked identity is bound to the browser, not a URL.** The callback sets a signed, HttpOnly
   `atproto_pending` cookie (30 minutes). `POST /api/auth/atproto/claim` links the DID only for the
   browser holding that cookie and only once it has a session. A forwarded link cannot attach
   someone else's DID to a new account.
4. **A DID belongs to one person.** Claim and link both refuse a DID linked to someone else
   (`ATPROTO_ACCOUNT_IN_USE` / `atproto_account_in_use`).
5. **A link finishes in the session that started it.** The callback checks that the signed-in
   person is the one who started the link (`atproto_session_changed` otherwise).
6. **Return targets are checked** against Better Auth's trusted origins. Anything else falls back
   to the default.

## 4. Endpoints

All under `/api/auth`, defined in `packages/atproto-auth/src/endpoints/`.

| Method and path                     | Purpose                                                    |
| ----------------------------------- | ---------------------------------------------------------- |
| `GET /atproto/client-metadata.json` | Client metadata (the `client_id`).                         |
| `GET /atproto/jwks.json`            | Public signing key.                                        |
| `POST /sign-in/atproto`             | Start sign-in for a handle. Returns `{ url }`.             |
| `POST /atproto/link`                | Start linking for the signed-in person. Returns `{ url }`. |
| `GET /atproto/callback`             | Where the server returns the browser. Always redirects.    |
| `GET /atproto/pending`              | Handle, display name and email hint for the sign-up form.  |
| `POST /atproto/claim`               | Link the parked DID to the signed-in person.               |
| `POST /atproto/pending/discard`     | Drop the parked identity.                                  |

Start, callback, pending and claim are rate limited.

## 5. Configuration

Bluesky sign-in is offered only when `ATPROTO_OAUTH_PRIVATE_JWK` is a real key **and**
`BETTER_AUTH_URL` is `https`, because ATProto servers must fetch the metadata URL. Local stacks
therefore keep passkeys only. `GET /v1/config` lists `atproto` in `oauthProviders` when it is on.

Generate a key with `node scripts/generate-atproto-oauth-key.mjs`. It prints one line: a P-256
private JWK with a dated `kid`. Store it as a server secret on the API. To rotate, generate a new
key and replace the secret. Rotation needs no coordination with ATProto servers, because they read
the JWKS URL.

## 6. Reuse across the studio

`@docket/atproto-auth` imports only Better Auth, the ATProto SDK and zod. It is written to move into
the studio's shared packages unchanged. An app mounts `atprotoAuth({ client, privateJwk, signUpURL })`
and decides for itself what its sign-up page does with a parked identity. `@docket/auth`'s
`configuredAtprotoPlugin` is the Docket example.

## 7. Not in scope

Writing to a person's repository, publishing Docket records, and ATProto Spaces. Those need stored
tokens and a namespace decision, and are covered by the ATProto assessment rather than this spec.
