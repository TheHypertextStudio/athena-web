# Sign in with ATProto, and usernames

> **Status**: Current as of 2026-12-12
> **Owner**: auth
> **Packages**: `@docket/atproto-auth` (protocol, studio-portable), `@docket/auth` (Docket policy)

People can sign in to Docket with any ATProto account (Bluesky runs the largest server, but anyone can
run one), and link one from **Settings → Connected accounts** or **Profile → Username**. The linked
account's handle is the person's Docket username. This is sign-in only. Docket reads who the person is, then revokes
the ATProto session at once. It keeps no token that can read or write the person's repository.

## 1. What a person sees

| Where                  | What happens                                                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/sign-in`, `/sign-up` | **Continue with ATProto** opens its own step, `/sign-in/atproto`, carrying `callbackURL`.                                                                                                                      |
| `/sign-in/atproto`     | One field takes a **handle** (`ada.bsky.social`, or a domain they own) or a **server address**. The server tries it as a handle, then as a server, whose picker asks who they are. Back returns to `/sign-in`. |
| Returning, linked      | A normal Docket session starts and the browser lands on the requested page (default `/open`).                                                                                                                  |
| Returning, not linked  | The browser goes to `/sign-up?with=atproto`. Name and email are prefilled. The person still verifies the email and creates a passkey.                                                                          |
| After sign-up          | The new account is linked to the ATProto account. Next time, either the passkey or the ATProto account signs them in.                                                                                          |
| Connected accounts     | **ATProto → Add account** opens the same handle-or-server field. When one is linked, the form says which username it replaces.                                                                                 |
| Profile → Username     | The handle (press to copy) and **Change**; **Add a username** when none is linked; **Link again** when the linked handle no longer verifies.                                                                   |

Failed round trips come back as `?error=atproto_*` and show application-owned copy next to the
control that started them (`apps/web/src/lib/atproto-sign-in.ts`). A failed sign-in returns to
`/sign-in/atproto`, a failed link to the page it started from.

## 2. Protocol choices

- **Confidential client.** Docket authenticates to ATProto servers with `private_key_jwt` and an
  ES256 key (`ATPROTO_OAUTH_PRIVATE_JWK`). The client metadata URL is the `client_id`:
  `${BETTER_AUTH_URL}/api/auth/atproto/client-metadata.json`. The public key is served at
  `/api/auth/atproto/jwks.json`. Both are cached for ten minutes.
- **Scopes.** `atproto account:email`. The email is a hint for the sign-up form only.
- **DPoP and PAR** are handled by `@atproto/oauth-client-node`.
- **Storage.** OAuth state, token sessions and parked identities live in Better Auth's existing
  `verification` table, encrypted with the auth secret, each with a short TTL. A linked identity is
  an `account` row with `providerId = 'atproto'` and `accountId = <DID>`, and no tokens.
- **One ATProto account per person** (migration `0198_atproto_username`): partial unique indexes
  make a DID belong to one person and give a person at most one ATProto account. Linking a different
  DID replaces the old row (`linkDid` in `packages/atproto-auth/src/flow.ts`).
- **Handles are cached, not owned.** They can change at any time on the person's server.
  `atproto_handle(did, handle, verified_at)` caches the last lookup; a handle verified in both
  directions is trusted for a day, "no verifiable handle" for an hour
  (`apps/api/src/lib/identity/atproto-handles.ts`).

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

## 6. Usernames

A Docket username is the verified handle of the person's linked ATProto account. Docket has no
usernames of its own, so there is nothing to reserve, rename, or squat: the handle is a domain the
person controls, and their server proves it.

- **API.** `handle` (string or null) on `GET /v1/me/account/profile`, on each `MemberOut` in the
  roster, and on a person's profile. Null means no linked account or a handle that does not verify.
- **Display.** The name leads and the handle follows, always as `@handle`, never shortened, never
  translated, with no badge. One line, truncated at the end, full handle in the title. People without
  one show nothing in its place. The DID is never shown. Components: `PersonHandle` (quiet text)
  and `CopyableHandle` (press to copy) in `apps/web/src/components/people/person-handle.tsx`.
- **Where.** Profile → Username, the account menu (under the name, in place of the email), People
  rows (under the name), and a person's page (under the name, copyable).
- **Finding people by username.** Mentions, search and people pickers match `@grace`, part of a
  handle (`grace.bsky`) or the whole handle, and show `@handle` as the person's second line. The
  member search document carries `@handle` as its summary and `handle` in its facets; the search
  registry joins it from the cache only, so projection never calls anyone's server. When a cached
  handle changes (first resolution after linking, a rename, or a handle that stops verifying),
  `handlesForDids` re-projects that person's member documents. Pickers match through each option's
  `keywords` (`memberKeywords` in `components/pickers/options.tsx`); the roster overlay that covers
  the index lag matches the same way. A leading `@` matches usernames only, never names.

## 7. Toward Docket data on any PDS

The DID, not the email, is the identity that survives a move between servers, so it is stored as the
account key and never derived from a handle. Usernames read from the person's own server for the same
reason. Publishing Docket records to a person's repository, and an organization's own repository,
are covered by the ATProto assessment.

## 8. Reuse across the studio

`@docket/atproto-auth` imports only Better Auth, the ATProto SDK and zod. It is written to move into
the studio's shared packages unchanged. An app mounts `atprotoAuth({ client, privateJwk, signUpURL })`
and decides for itself what its sign-up page does with a parked identity. `@docket/auth`'s
`configuredAtprotoPlugin` is the Docket example.

## 9. Not in scope

Writing to a person's repository, publishing Docket records, and ATProto Spaces. Those need stored
tokens and a namespace decision, and are covered by the ATProto assessment rather than this spec.
