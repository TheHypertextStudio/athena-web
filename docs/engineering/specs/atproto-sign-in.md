# Sign in with ATProto, and usernames

> **Status**: Current as of 2026-12-12 (DID as account identity)
> **Owner**: auth
> **Packages**: `@docket/atproto-auth` (protocol, studio-portable), `@docket/auth` (Docket policy)

People can sign in to Docket with any ATProto account (Bluesky runs the largest server, but anyone can
run one). The account's DID is the Docket account's own identity, not one more linked login: it is
stored on the account (`user.did`), set once, and its handle is the person's Docket username. An
account without a DID can adopt one from **Profile → Username**. This is identity only. Docket reads
who the person is, then revokes the ATProto session at once. It keeps no token that can read or
write the person's repository.

The concept and its principles: [DID as Docket's account identity](https://claude.ai/artifact/8AW4eWQDnsiyWM5vU32gGf).

## 1. What a person sees

| Where                  | What happens                                                                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/sign-in`, `/sign-up` | **Continue with ATProto** opens its own step, `/sign-in/atproto`, carrying `callbackURL`.                                                                                                                                                                                   |
| `/sign-in/atproto`     | One field takes a **handle** (`ada.bsky.social`, or a domain they own) or a **server address**. The server tries it as a handle, then as a server, whose picker asks who they are. Back returns to `/sign-in`.                                                              |
| Returning              | The account whose DID it is gets a normal session and lands on the requested page (default `/open`). A move to another server changes nothing, because the DID stays the same.                                                                                              |
| New DID                | The browser goes to `/sign-up?with=atproto`. Name and email are prefilled. The person verifies the email with Docket's code, and **Create account** creates the account with the DID as its identity and signs them in. No passkey is required: their server signs them in. |
| Email already in use   | Sign-up says so and links to **Sign in**, returning to Profile, where they can use the ATProto account on the account they already have.                                                                                                                                    |
| Connected accounts     | ATProto is not listed. It is the account itself, not a connection.                                                                                                                                                                                                          |
| Profile → Username     | With a DID: the handle (press to copy) and **Signs in through `<server>`**, linked. Nothing to change. A handle that no longer verifies says so and points to the server. Without a DID: **Use your ATProto account**, whose field says the choice is permanent.            |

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
  `verification` table, encrypted with the auth secret, each with a short TTL. The DID lives on the
  user row as `user.did`, a field the plugin declares (`input: false`), with no tokens anywhere.
- **One DID per account, set once** (migration `0200_atproto_did_identity`, which moved the linked
  rows of `0198` onto their users): `user_did_uq` makes a DID belong to one account. An account that
  has a DID never takes a different one (`adoptDid` in `packages/atproto-auth/src/accounts.ts`).
- **Handles and servers are cached, not owned.** They can change at any time on the person's side.
  `atproto_handle(did, handle, server, verified_at)` caches the last lookup; a handle verified in
  both directions is trusted for a day, "no verifiable handle" for an hour
  (`apps/api/src/lib/identity/atproto-handles.ts`). `server` is the host the person signs in at:
  the first authorization server in the PDS's `/.well-known/oauth-protected-resource` metadata,
  else the host of the DID document's `#atproto_pds` service. Bluesky accounts live on internal
  hosts such as `morel.us-east.host.bsky.network` but sign in at `bsky.social`, which is the name
  people recognize.

## 3. Trust rules

These are the decisions that keep a third-party server from controlling Docket accounts.

1. **An ATProto server never creates a Docket account by itself.** A DID account is created only
   after Docket verifies an email with its own code (`verifyAtprotoSignUp` consumes the single-use
   intent). An unknown DID is parked and sent to sign-up.
2. **The reported email is never trusted.** A self-hosted server can claim any address. It is never
   used to find or link an existing account, and sign-up verifies it like any typed email.
3. **A parked identity is bound to the browser, not a URL.** The callback sets a signed, HttpOnly
   `atproto_pending` cookie (30 minutes). `POST /api/auth/atproto/sign-up` creates an account only
   for the browser holding that cookie. A forwarded link cannot make someone else's DID a new
   account's identity.
4. **A DID belongs to one account, and an account keeps its DID.** Sign-up and adoption refuse a
   DID another account has (`ATPROTO_ACCOUNT_IN_USE` / `atproto_account_in_use`), and adoption
   refuses to replace a DID (`atproto_identity_set`).
5. **A verified email never adds a credential to a DID account.** Passkey sign-up refuses an email
   whose account has a DID, as it does one with a passkey or a linked provider, and a DID counts as
   a way to sign in when someone removes their last passkey.
6. **Adoption finishes in the session that started it.** The callback checks that the signed-in
   person is the one who started it (`atproto_session_changed` otherwise).
7. **Return targets are checked** against Better Auth's trusted origins. Anything else falls back
   to the default.

## 4. Endpoints

All under `/api/auth`, defined in `packages/atproto-auth/src/endpoints/`.

| Method and path                     | Purpose                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /atproto/client-metadata.json` | Client metadata (the `client_id`).                                                                                        |
| `GET /atproto/jwks.json`            | Public signing key.                                                                                                       |
| `POST /sign-in/atproto`             | Start sign-in for a handle. Returns `{ url }`.                                                                            |
| `POST /atproto/link`                | Start adopting a DID for the signed-in account. Returns `{ url }`.                                                        |
| `GET /atproto/callback`             | Where the server returns the browser. Always redirects.                                                                   |
| `GET /atproto/pending`              | Handle, display name and email hint for the sign-up form.                                                                 |
| `POST /atproto/sign-up`             | `{ name, proof }`: create the account whose identity is the parked DID, and sign it in. Mounted only with `verifySignUp`. |
| `POST /atproto/pending/discard`     | Drop the parked identity.                                                                                                 |

Start, callback, pending and sign-up are rate limited.

## 5. Configuration

Bluesky sign-in is offered only when `ATPROTO_OAUTH_PRIVATE_JWK` is a real key **and**
`BETTER_AUTH_URL` is `https`, because ATProto servers must fetch the metadata URL. Local stacks
therefore keep passkeys only. `GET /v1/config` lists `atproto` in `oauthProviders` when it is on.

Generate a key with `node scripts/generate-atproto-oauth-key.mjs`. It prints one line: a P-256
private JWK with a dated `kid`. Store it as a server secret on the API. To rotate, generate a new
key and replace the secret. Rotation needs no coordination with ATProto servers, because they read
the JWKS URL.

## 6. Usernames

A Docket username is the verified handle of the account's DID. Docket has no
usernames of its own, so there is nothing to reserve, rename, or squat: the handle is a domain the
person controls, and their server proves it.

- **API.** `handle` (string or null) on `GET /v1/me/account/profile`, on each `MemberOut` in the
  roster, and on a person's profile. Null means no DID or a handle that does not verify. The own
  profile also carries `did` and `server`, for clients and for later record writes; other people's
  DIDs are not served.
- **Display.** The name leads and the handle follows, always as `@handle`, never shortened, never
  translated, with no badge. One line, truncated at the end, full handle in the title. People without
  one show nothing in its place. The DID is never shown in the UI. Components: `PersonHandle` (quiet text)
  and `CopyableHandle` (press to copy) in `apps/web/src/components/people/person-handle.tsx`.
- **Where.** Profile → Username (with the server that signs them in), the account menu (under the name, in place of the email), People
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

The DID, not the email, is the identity that survives a move between servers, so it is the account's
own key and never derived from a handle. Usernames and servers are read from the person's own DID
document for the same reason. Publishing `com.clearthedocket.*` records to a person's repository,
and whether organization work lives in an organization's own repository, are later phases. That
choice (organization owns work, or person owns records) must be made before any record is written.

## 8. Reuse across the studio

`@docket/atproto-auth` imports only Better Auth, the ATProto SDK and zod. It is written to move into
the studio's shared packages unchanged. An app mounts
`atprotoAuth({ client, privateJwk, signUpURL, verifySignUp })` and decides for itself what proof a
new DID account needs; Docket's is a verified email. `@docket/auth`'s
`configuredAtprotoPlugin` is the Docket example.

## 9. Not in scope

Writing to a person's repository, publishing Docket records, and ATProto Spaces. Those need stored
tokens and a namespace decision, and are covered by the ATProto assessment rather than this spec.
