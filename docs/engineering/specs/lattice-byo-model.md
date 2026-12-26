# Bring your own model: Athena on a Lovelace Lattice device

> **Reader**: the maintainer who must ship and verify the Docket–Lattice production round trip
> **Required action**: preserve the no-fallback boundary and complete both production proofs
> **Status**: deployed; production durable correlation and recovery verified; synthetic staging proposals rejected; dedicated staging mail installed; deployed relay two-instance/restart gate remains open
> **Owner**: Athena model backend
> **Last updated**: 2026-10-06

Someone can point Athena's model work at a computer they own. They authorize Docket from their
Lovelace account, pick one of the machines they have paired with Lattice, and from then on Athena's
chat replies are generated there instead of on Docket's model service. Personal Athena assignment
jobs use the same machine through a durable sealed relay work item. Docket retains the work
identity, reply key, progress cursor, and review state until the job settles.

The reason to want this is not novelty. It is that "where did my data go" becomes answerable: the
prompt, the workspace context, and the reply never leave a machine the person controls.

---

## 1. What Lattice is, in the terms this document needs

Lovelace Lattice is a compute network. A **personal runtime** is one computer someone has paired
with it — a laptop or desktop running the `lattice-daemon`, which fronts a local model server
(Ollama or LM Studio). The daemon polls **outbound**; there is no inbound port, no tunnel, and no
callback from the cloud into the home network.

Work reaches that machine through Lovelace's **hosted gateway**. Chat sends an ordinary
OpenAI-compatible request with the model selector `lattice:personal:<latticeId>`. Assignment work
sends a caller-minted work id and a sealed schema-version-2 `agent_task` through the public personal
relay routes. The daemon polls outbound in both cases.

**Docket never talks to the device.** It talks to the gateway. That is not an implementation
detail — it is what makes the feature work for a laptop behind NAT on hotel wifi.

## 2. The credential model, and why it cannot be a key

The thing being authorized is a _person's own hardware_. A developer API key proves which developer
is calling; it cannot express whose laptop to wake. Lattice enforces this at the SDK boundary:
personal-runtime dispatch with an API-key credential throws
`PersonalRuntimeRequiresUserTokenError` **before any request is sent**.

So the credential is a per-user OAuth grant, obtained through **Connect with Lovelace**. This is
intentionally the same native account-chooser experience as “Sign in with Lovelace,” but it does
not replace the person's Docket session: it authorizes Docket to use that person's Lattice
resources.

- **Issuer**: `https://auth.uselovelace.com` (`/oauth/authorize`, `/oauth/token`).
- **Client**: public client `docket-athena`.
- **Flow**: authorization code + PKCE (S256). Docket stores no client secret for this grant.
- **Stored**: access token, refresh token, granted scope — sealed with AES-256-GCM
  (`lattice_credential.ciphertext`). No Lovelace password ever reaches Docket.

### FedCM-first authorization, OAuth-owned credentials

One explicit **Connect with Lovelace** or **Reconnect Lovelace** click starts a short-lived
authorization attempt. The API returns two transports for that same OAuth authorization-code +
PKCE request:

1. A browser-safe FedCM provider request containing only the public client id, redirect URI, exact
   scopes, state, and S256 code challenge.
2. The ordinary Lovelace authorization URL for browsers without FedCM and for an explicit fallback.

When `IdentityCredential` and the Credential Management API are available, Docket invokes
`navigator.credentials.get()` with active mode from that click. Lovelace either resolves the
native ceremony with a one-time OAuth authorization code or continues into its own consent page and
then resolves the same ceremony. Docket posts the code to
`POST /v1/me/athena/lattice/authorize/code`; only the API can open the sealed verifier and
exchange the code for tokens.

If the browser does not expose FedCM, Docket navigates to Lovelace immediately from the original
click. Once a native dialog is invoked, Docket keeps an explicit **Continue on Lovelace** action
visible while it waits. A browser that never finishes the dialog is aborted after 45 seconds and
the same redirect remains available. When Lovelace itself answers the ceremony with an error, the
browser reports `IdentityCredentialError` and Docket opens the redirect, because the person already
chose to continue and the native route cannot finish. Dismissing the dialog never redirects. The
settings page renews its prepared attempt five minutes before it expires while the page is visible,
so a tab left open does not start a sign-in that can no longer complete. The redirect callback and FedCM completion endpoint call the same
attempt-completion service, so scope validation, one-time consumption, credential sealing, and
connection transitions cannot drift between transports.

An authorization attempt is not the active credential. Its state hash, sealed PKCE verifier,
connection and owner binding, expiry, and terminal outcome live in
`lattice_authorization_attempt`. A declined or failed reconnect therefore leaves an existing grant
and device selection intact. Completion is owner-bound and one-time; a replay returns the recorded
terminal outcome without exchanging the code again.

### The scopes, and the ones deliberately not requested

| Scope                          | Why Athena needs it                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `openid`                       | Give the grant a stable Lovelace subject without requesting profile fields Docket does not use.           |
| `offline_access`               | Refresh the owner grant without sending the person through consent for every job.                         |
| `lattice:compute:inference`    | Use an existing personal runtime for chat and durable relay work.                                         |
| `lattice:compute:catalog:read` | Populate the device and model surface from the gateway catalog instead of a Docket-owned hard-coded list. |

Not requested, and why:

| Scope                                     | Why not                                                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lattice:compute:personal_runtime:manage` | Creates, revokes, and mints daemon credentials for devices. Athena sends work to machines the person already paired; it has no business minting machine credentials on their account.             |
| `lattice:compute:marketplace`             | Permits routing onto shared third-party capacity. The entire point of the feature is that work runs on the person's own machine, so Athena must not even hold the authority to send it elsewhere. |
| `lattice:compute:usage:read`              | Billing history. Athena never shows it.                                                                                                                                                           |
| `lattice:compute:streaming`               | The session/WebSocket family. Athena's Lattice turns use request/response.                                                                                                                        |

A narrowed grant is caught at the callback (`missingLatticeScopes`) and the connection is marked
`insufficient_scopes` rather than being discovered mid-conversation later.

## 3. The invariant: no silent fallback, ever

**If the chosen device cannot serve a turn, the turn fails with a reason. It never runs somewhere
else.**

This is the whole feature. Someone who chose local inference for privacy must be able to tell, from
inside Docket, whether their data left the machine — and a quiet hop to a cloud model would take
that away without any visible signal.

It is enforced at four layers, deliberately redundantly:

1. **The gateway.** `runtime_unreachable` is terminal upstream; the gateway does not reroute a
   personal-runtime request onto shared capacity.
2. **`runLatticeChat`** checks readiness before dispatch and maps every failure to a
   `LatticeUnavailableReason`. There is no branch that returns text on failure.
3. **`LatticeAgentTurnRuntime.streamTurn`** does not catch. A port failure propagates with its
   reason intact. Its deliberate public entry point is
   `@docket/athena/turn/adapters/lattice`.
4. **`resolveOwnerBackend`** keeps an enabled, selected device in charge even after the grant is
   rejected. It throws rather than degrading when the connection is in an error state or cannot
   produce a usable token. Only the owner's explicit Turn off or Disconnect returns Athena to the
   deployment backend.

An expired or narrowed grant remains visible in Settings with its selected device and a
reason-specific reconnect action. A failed reconnect keeps the existing sealed grant and device
choice. A successful device read restores the connection to its usable state.
After a selected device answers an interactive turn, Docket clears an older transient failure from
Settings. The update requires the same enabled device and a connected grant, and only clears a
failure recorded before that gateway request began. A later failure or revoked grant remains visible
when an earlier request completes out of order.

An interactive turn that reaches an unavailable selected runtime fails the claimed generation.
When the send is asynchronous, Docket saves a stable Lattice reason code in an error activity and
the web conversation shows wake-or-reconnect guidance with the original prompt available to retry.
A synchronous refusal returns a `503` Problem with the stable `lattice_unavailable` code. Neither
path displays provider diagnostics. Backend resolution runs inside the generation's failure handler
so an unusable grant settles the claimed run as failed instead of leaving it running until its
lease expires.

Tests count Docket generation rows and remote submissions. Before each submission Docket reads the
owner's devices from the relay (`checkDevice` in `lattice-delegations/device.ts`). When the selected
device is gone from the account or has no usable key, the delegation fails at once. When it is
offline, the delegation stays `prepared` and is checked again on each scheduler pass for five
minutes (`DEVICE_WAIT_MS`), then fails. The production scheduler runs every minute, so a device that
comes back is noticed within about a minute. None of these submit anything or produce Docket
generation rows. The owner can choose where the work goes at any point; see **Held up by a device**
in section 7.

The sequence diagram separates the two execution paths and shows where Docket owns durable state:
[`lattice-athena-round-trip.mmd`](./lattice-athena-round-trip.mmd).

## 4. Tool calling over a text-only wire

Lattice's OpenAI-compatible surface carries `{ role, content: string }`. Its request type has no
`tools` field, its message type has no `tool_calls` array and no `tool` role, and its response
carries a single text message (upstream `OpenAiChatMessage` / `OpenAiChatCompletionResponse`).
Athena's loop is built on tool calls. Something has to bridge that, and the only place a bridge can
live is inside the text.

The private text-protocol module behind `@docket/athena/turn/adapters/lattice` defines one:

- Tools are described in the system prompt, each with the **shape-preserving** part of its JSON
  Schema: every keyword that decides what input is valid (`type`, `properties`, `required`,
  `enum`, `items`, `anyOf`, …) rendered as compact JSON, with documentation-only keywords
  (`description`, `title`, `examples`, `$comment`, …) removed at every level and the tool's own
  description cut to its lead paragraph. Validation still runs against the registered schema. A
  paraphrase of the shape would produce inputs that fail validation, and recovering costs a whole
  turn on the person's hardware; but a local model also pays prompt processing for every token of
  every tool on every turn, and the full toolbox with its prose ran a one-line turn to ~40k
  tokens — more than a 32k-context model accepts. The paired model must be loaded with at least a
  **64k context** (on the Mac Studio the LM Studio watchdog loads `poolside/laguna-s-2.1` at
  65,536), and the gateway allows a personal runtime five minutes for a standard turn, which
  Docket's turn timeout matches.
- A call is a lone fenced JSON block: `{"tool": "<name>", "input": { … }}`.
- A result comes back as a user message prefixed `TOOL RESULT (<id>) OK|FAILED`.

The parser's three rules exist to stop a model's _description_ of a tool call from becoming a real
one:

1. A tool call is the whole reply, or it is prose. More than ~40 characters of surrounding text
   means the model was explaining.
2. Two blocks is prose — picking one would be a guess.
3. Malformed JSON is never repaired, and a call to a tool that was not offered this turn is prose.

A reply ending in unsupported `<tool_call>…</tool_call>` syntax receives one model correction request. No tool runs from that XML, and the adapter does not infer arguments. The correction must use the same fenced JSON protocol or give an ordinary final answer. Repeated XML fails the turn instead of silently completing it. The normal tool registry, input validation, authority checks, and approval policy still govern a corrected call.

Tool-use ids are deterministic (`toolu_lat_0000`, continuing the transcript's count) because the id
is the join key between a `tool_use` block and its `tool_result`, and both are persisted — a
conversation resumed after a restart must pair them exactly as it did the first time.

`thinking` blocks are dropped when flattening: their provider signature is meaningless to a local
model, and replaying another model's private deliberation as instruction is worse than dropping it.

## 5. Per-user backend resolution

`resolveModelBackend` in `@docket/athena/turn/model-backend` picks a backend from the **process**
environment. That is right for the tiers Docket operates (the Cloudflare model router on Docket's
key, or direct provider access) because those are properties of the deployment. It cannot express
Lattice, which is a property of a _person_.

`apps/api/src/routes/lattice-backend.ts` is the per-owner layer above it. The agent loop asks it
once per turn:

```ts
const turnRuntime = deps.turnRuntime ?? (await resolveOwnerTurnRuntime(session.ownerUserId));
```

No connection, a disabled connection, or no device choice uses the container's process-level
runtime. Once an owner enables a selected runtime, a failure propagates as a Lattice error. Docket
does not switch that turn to the process-level runtime.

`@docket/athena` takes **no** dependency on `@docket/integrations`. The network edge arrives as an
injected `LatticeChatPort`, exposed by `@docket/athena/turn/adapters/lattice` and wired by
`apps/api`, which already depends on both. That keeps OAuth and HTTP out of the domain package that
defines the port.

## 6. Data model

| Table                           | Holds                                                                                                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lattice_connection`            | One row per Better Auth user: status, `enabled`, the chosen runtime, granted scope, and the last failure code.                                                                                                                      |
| `lattice_credential`            | The AES-256-GCM sealed OAuth tokens, joined by a compound owner foreign key.                                                                                                                                                        |
| `lattice_authorization_attempt` | A short-lived owner- and connection-bound OAuth attempt: hashed state, sealed PKCE verifier, requested scope, expiry, and one-time terminal outcome. It is separate from the active credential.                                     |
| `agent_session`                 | The execution surface. Assignment sessions delegated to the relay use `execution_surface = lattice`.                                                                                                                                |
| `agent_delegation`              | One durable assignment job with owner, assignment, session, task, connection, runtime, logical submission id, work id, sealed reply key, relay cursor, next poll time, failure, outcome, proposal, and result acknowledgement time. |

Per user, not per organization: a coworker cannot point the team's Athena at a laptop they do not
own. Two constraints carry real weight:

- `lattice_connection_enabled_needs_device_check` — a connection cannot be switched on without a
  device, so an enabled row can never fail every turn at dispatch time instead of being visibly
  incomplete in Settings.
- `lattice_credential_connection_owner_fk` — a compound FK, so sealing one person's tokens against
  another person's connection row is impossible even through a bug in the route layer.

`lattice_connection_id_owner_uq` is a table **constraint**, not a unique index, because Drizzle
emits constraints inside `CREATE TABLE` but unique indexes _after_ `ALTER TABLE … ADD CONSTRAINT`.
As an index it produced a migration that failed with `42830` whenever the batch also contained other
new tables. This was caught by `apps/api/tests/lattice/lattice-flow.test.ts`, not by review.

Docket stores the reply key and caller-minted work id before the first network request. A retry
reuses both identifiers. Terminal settlement clears the reply key in the same transaction that
records the outcome. The state machine is in
[`lattice-delegation-state.mmd`](./lattice-delegation-state.mmd).

For a new personal assignment, Docket claims and submits its prepared delegation as soon as the
transaction commits. This starts the selected Mac's work without waiting for the next cron tick.
The same claim and logical submission id let the one-minute sweep recover an interrupted request
without duplicating work. The sweep also polls for sealed results; the current relay controller
contract has no result callback to Docket, so result visibility can still lag by up to one tick.

The gateway's personal runtime record includes its authenticated Lovelace `accountId`. Device
selection stores that binding with the selected runtime; a later successful device read repairs
connections selected by older Docket builds. The public Settings device response omits account ID.
Durable authorization checks the stored account and runtime together before submission.

## 7. Surfaces

`GET|PATCH|DELETE /v1/me/athena/lattice`, `POST /v1/me/athena/lattice/authorize`,
`POST /v1/me/athena/lattice/authorize/code`, `GET /v1/me/athena/lattice/devices`,
`POST /v1/me/athena/lattice/device`, `POST /v1/me/athena/sessions/:id/resends`, and the browser
callback at `/internal/integrations/lattice/callback`.

Durable assignment jobs use the OAuth-protected gateway routes
`GET /v1/personal-relay/lattices`, `POST /v1/personal-relay/work-items`,
`GET /v1/personal-relay/work-items/:workId/events`, and
`PUT /v1/personal-relay/work-items/:workId/cancellation`. After Docket stores a terminal result it
calls `PUT /v1/personal-relay/work-items/:workId/result-acknowledgement`, which lets the relay delete
the sealed result and progress ciphertext. The gateway derives the Lovelace account from the token.
Docket never supplies an authoritative account identity.

**Settings availability reads return 200, not 409.** Every Lattice failure has an actionable cause
— wake the machine, start the daemon, reconnect, pick another device — so Settings receives a stable
`unavailableReason` and renders an instruction. A refused interactive turn uses the separate
`lattice_unavailable` Problem code because that requested work did not complete.

The API returns codes; `apps/web/src/app/(app)/settings/athena/lattice-copy.ts` owns every word a
person reads. No gateway message, issuer `error_description`, or DNS failure text is ever rendered.

**Turnkey, measured:** three user actions from disconnected to running (Connect → Approve on
Lovelace → pick a computer), zero text fields for URLs/keys/tokens, zero terminal commands. The
recording that measures it is `apps/web/e2e/lattice/capture-lattice-flow.ts`, which counts the
actions and asserts the input count is 0.

**Routing by label.** A task labeled `lattice` that is assigned to or created by a person with an
enabled Lattice connection becomes that person's Athena assignment automatically
(`apps/api/src/agent/lattice-routing.ts`). The five-minute Athena trigger tick runs the routing, so it
inherits that floor. Each machine runs at most one delegation (`prepared` or `submitted`) at a time;
the rest wait in priority, due date, then age order. A task is routed once per owner, and only while
it is free by the rule `next_work` uses (`isFree` in `services/work-queue-candidates.ts`): open, not
claimed, not blocked by an open task, and not waiting for a person. The assignment's result
returns as a proposal in Needs you like any other. `GET /v1/hub/working` shows routed work with its
machine name and state and reports the waiting count as `latticeQueued`.

**Ready work.** A machine with a free slot and no labeled task waiting takes the task `next_work`
would hand the owner's agents next, under each workspace's own pickup rule. The owner turns this off
with `readyWork` on `PATCH /v1/me/athena/lattice`, shown in Settings as "Start tasks agents can pick
up". It is on by default.

**Held up by a device.** A session whose run is waiting for its device, or failed because of it,
carries `deviceFailure` on its detail: a `reason` (`offline`, `missing`, `unavailable`, or
`no_reply`), the device's name when the work was sent, `waiting`, and `canResend`. The work entry shows the reason and one button for each
ready device. `POST /v1/me/athena/sessions/:id/resends` takes the chosen `deviceId`, saves it as the
connection's device, turns the connection on if it was off, cancels the run if it was still waiting,
and starts a new run of the same assignment. It answers `lattice_unavailable` when that device is not ready and `conflict` when the
work was already sent again. A run that failed on the device for its own reasons
(`execution_failed`) is not a device failure and offers no device.

While the selected device cannot take work, routing starts one labeled task, which tells the
owner, and holds everything else until the device is back or the owner picks another. A relay that
cannot be read says nothing about the device, so routing continues as normal.

**Failures.** After three failed runs in a row a machine is sent nothing for an hour after the last
one, so a machine that is asleep or has lost its model does not fail its way through the queue. The
pause ends by itself, and one more failure starts another. Canceled runs do not count.
`/v1/hub/working` reports it as `latticeRestsUntil`. A task whose run failed goes back to the agent
work queue, but not to the same owner's machine.

## 8. Independence from Docket's fallback backend

Lattice is selected by the user, not by the deployment. An owner with a connected, enabled device
is resolved to that device before Athena reads the process-level fallback runtime. Therefore an
absent or misconfigured Docket-operated model provider cannot hide Lattice, reject its consent
flow, or prevent that owner's turn from running locally.

The process-level backend remains the fallback for registered agents and for owners who have not
enabled Lattice. Its production readiness is a separate launch concern; it is not a prerequisite
for choosing personal compute. The production-mode end-to-end test deliberately leaves the
fallback unconfigured: enabled Lattice turns complete, while an unconnected or disabled owner
reaches the fallback's normal configuration error.

## 9. Environment

| Var                        | Required       | Meaning                                                                                           |
| -------------------------- | -------------- | ------------------------------------------------------------------------------------------------- |
| `LATTICE_CLIENT_ID`        | for Lattice    | Registered client ID or the web origin's `/.well-known/lattice-client.json` URL.                  |
| `LATTICE_LEGACY_CLIENT_ID` | migration only | Prior public client ID for old encrypted grants and pending attempts without a recorded identity. |
| `LATTICE_CLIENT_SECRET`    | no             | Legacy confidential-client compatibility only. The public FedCM/PKCE client uses no secret.       |
| `LATTICE_ACCOUNTS_ISSUER`  | for Lattice    | Explicit authorization-server issuer; no implicit provider host.                                  |
| `LATTICE_GATEWAY_URL`      | for Lattice    | Explicit callable gateway URL; no implicit provider host.                                         |
| `LATTICE_RESOURCE_URL`     | no             | OAuth resource identifier when different from the configured gateway URL.                         |

The OAuth client identifies Docket during consent; it is application infrastructure, not the model
credential. Every model grant, device choice, and enablement state still belongs to the individual
user. The user never enters a gateway URL, API key, or token. A deployment that sets none of these
OAuth values keeps Lattice unavailable.

Docket publishes its public client metadata at `/.well-known/lattice-client.json`. The web app
proxies that path to the API without redirecting it, so the verified client identifier belongs to
the same origin as the FedCM relying party. `WEB_URL` supplies that identity and `API_URL` supplies
the exact callback; the document requests the same four scopes and resource as authorization.
`SUPPORT_EMAIL` supplies its `contacts` entry. Lovelace refuses an outside app until someone confirms
the support address from an email it sends there, so use a mailbox that a person reads.
The document contains no credential or user data, uses `token_endpoint_auth_method: none`, and
supports authorization code plus refresh. Its resource list is an explicit Lovelace extension.
Deploy and publicly verify the document before changing `LATTICE_CLIENT_ID` to its URL. Existing
registered clients remain usable during this transition. No vendor source entry is needed for
Docket or its deployment hosts.

Before switching the client ID, set `LATTICE_LEGACY_CLIENT_ID` to the previously deployed public
client identity. Every newly created attempt and token record now stores its originating client
ID inside the existing encrypted payload. Exchange and refresh honor that identity; old records
use the explicit legacy value. This prevents a deployment's CIMD migration from invalidating
previously authorized grants or the short-lived attempts already in flight. Keep the legacy value
until old grants have been refreshed into the new record shape or replaced through reauthorization.

When a renewal fails for any reason other than `invalid_grant`, the grant stays connected and the
failure count and next attempt time are saved in the same encrypted payload. The second attempt may
happen at once. After that the wait is 2, 4, 8 and then 15 minutes, and calls made meanwhile fail
with `gateway_error` without contacting Lovelace. A successful renewal or a new connection clears
the count. Without this wait, the scheduler asked again every minute for as long as work was
unfinished.

A client ID that is a URL must keep answering at that URL. Lovelace fetches it again on renewal and
refuses a redirect or a document that names another address. The web app moved from
`clearthedocket.com` to `app.clearthedocket.com` in December 2026, so the marketing site serves
`apps/docket-site/public/.well-known/lattice-client.json` for accounts linked before then. New links
use the app's document. Keep the old file's privacy, terms and support values as they are, because
Lovelace's approval covers those exact values and a renewal without approval ends the link. Remove the
file only when no stored grant names the old address.

`apps/web/e2e/lattice/verify-fedcm-live.ts` runs the real Chromium FedCM dialog through CDP in
headless mode, including code exchange and Docket's authenticated Lattice device request. Supply
`APP_URL` and, when needed, `LATTICE_BROWSER_STORAGE_STATE` from a normal authenticated test browser
export. It never reads browser cookie databases or replaces provider responses. A new consent
requires the operator to explicitly set `LATTICE_TEST_ALLOW_CONSENT=true`; otherwise the harness
leaves that approval incomplete. Approval also requires `LATTICE_TEST_CONSENT_ORIGIN` identifying
the provider's trusted Accounts UI origin; the harness verifies the exact return to the selected
provider's continuation bridge before clicking. `LATTICE_TEST_ACCOUNT_EMAIL` selects the intended account when the
chooser offers more than one. A successful device request proves the grant reaches Lattice, but
does not replace the separate real inference acceptance gate.

The Lovelace OAuth registration must be a public client that requires PKCE, allow Docket's exact
web origin for FedCM, allow the exact Docket callback URI for redirect OAuth, and allow only the
four scopes above. Lovelace's `feature.auth.fedcm_oauth_authorization` flag gates the
OAuth-code-through-FedCM assertion path and fails closed. Rollout order is therefore: deploy the
Lovelace provider support and flag definition, register the Docket client without a secret, apply
Docket migration `0122_certain_hobgoblin.sql`, deploy Docket API and Web, enable the Lovelace flag,
then prove native Chrome and redirect-only ceremonies against the deployed origins.

Submission and polling are product settings. The `service_control` table holds one row per control
(`lattice_submissions` and `lattice_polling`), staff change them from the admin console, and the
immediate submission path and one-minute sweep read them before acting, so a change takes effect
on the next request or tick.
Turning submission off stops new durable submissions while existing work continues to settle.
Turning polling off holds the delegation rows, work ids, and encrypted keys in place until polling
resumes. A key with no row reads as enabled, so a fresh deployment serves the capability before
anyone opens the console.

## 10. The SDK

Docket imports the official Lovelace package surfaces from the reviewed source:
`@reasonabletech/lattice-client`, `@lovelace-ai/compute`,
`@lovelace-ai/lattice-relay-client`, and `@lovelace-ai/lattice-relay-crypto`. The source no longer
contains a copied gateway protocol. Lovelace has published version `0.0.1` of these four direct
dependencies plus the transitive `@lovelace-ai/acsp` package. Docket's lockfile resolves them from
the registry without a `link:` or `file:` override.

## 11. Files

| Path                                                         | What                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `packages/integrations/src/lattice-sdk.ts`                   | The narrow re-export surface for the official Lovelace packages.         |
| `packages/integrations/src/lattice-oauth.ts`                 | PKCE flow, token exchange, refresh, scope check.                         |
| `packages/integrations/src/lattice-gateway.ts`               | Device discovery, turn dispatch, error→reason mapping.                   |
| `domains/athena/src/turn/internal/lattice-tool-protocol.ts`  | Private text-tool protocol; reached through the adapter.                 |
| `domains/athena/src/turn/adapters/lattice.ts`                | `LatticeAgentTurnRuntime`, `LatticeChatPort`, and transcript flattening. |
| `domains/athena/src/turn/model-backend.ts`                   | Process-level backend selection.                                         |
| `apps/api/src/routes/lattice.ts`                             | The owner-only REST surface.                                             |
| `apps/api/src/routes/lattice-connection.ts`                  | Load/seal/refresh one person's grant.                                    |
| `apps/api/src/routes/lattice-oauth.ts`                       | The browser callback.                                                    |
| `apps/api/src/routes/lattice-authorization.ts`               | Attempt creation and shared FedCM/redirect completion.                   |
| `apps/api/src/routes/lattice-backend.ts`                     | Per-owner backend resolution for the agent loop.                         |
| `apps/api/src/agent/lattice-delegations.ts`                  | Docket-owned durable job state, polling, proposal, and cancellation.     |
| `apps/api/src/agent/lattice-delegation-runtime.ts`           | Official relay client and crypto adapter.                                |
| `apps/api/src/agent/lattice-routing.ts`                      | Label routing to the owner's machine, with per-machine concurrency.      |
| `apps/web/src/app/(app)/settings/athena/lattice-section.tsx` | The settings surface.                                                    |
| `apps/web/src/app/(app)/settings/athena/lattice-fedcm.ts`    | The active FedCM request and explicit redirect fallback boundary.        |
| `apps/web/src/app/(app)/settings/athena/lattice-copy.ts`     | Application-owned copy per reason.                                       |
| `packages/db/src/schema/agents.ts`                           | Lattice connection, credential, session surface, and delegation records. |
| `packages/db/drizzle/0112_agent-delegation.sql`              | The durable delegation migration.                                        |
| `packages/db/drizzle/0122_certain_hobgoblin.sql`             | Short-lived Lattice authorization attempts.                              |

## 12. Evidence

- `docs/engineering/evidence/lattice-local-device-run.md` — a real Athena turn answered by a model
  running on a real machine, with the device's own log as corroboration and the offline case
  showing zero dispatches. Regenerate with
  `pnpm --filter @docket/api exec tsx tests/lattice/verify-lattice-local.ts`.
- `apps/api/tests/lattice/lattice-flow.test.ts` — the whole flow, hermetically, in CI.
- `apps/web/.data/design-review/lattice/` — the recorded UI flow at both widths in both themes.

### Production acceptance, October 4, 2026

Immediate submission and one-minute recovery shipped on `318f0429a`; CI `37143543391` and
production deploy `37144600597` passed. This changes admission latency: new assignments attempt
submission after their durable row commits. The Scheduler recovers refused/interrupted submissions
and collects results; it does not schedule the normal initial dispatch.

The original task `01KZHHQZPG6RMQRV6REBN8MB1Z` remains backlog with no assignee/delegate change.
Both normal web assignments produced useful, unapproved comment proposals on that task.
Production WIF audit `37189175988` joined each to exactly one delegation, logical submission,
Mac Studio work item, and returned action:

| Record             | Original recovery run               | Current task-context run            |
| ------------------ | ----------------------------------- | ----------------------------------- |
| Assignment         | `01M41GY6TZ6Z6AF87E2RS56PRB`        | `01M41KQSTHHXHKV61ZT4DXRW8K`        |
| Delegation         | `01M41GY71M1BYRR15A1Y570NZ9`        | `01M41KQT1VRBSR1PX33ZZ1WEM2`        |
| Logical submission | `athena:01M41GY71M1BYRR15A1Y570NZ9` | `athena:01M41KQT1VRBSR1PX33ZZ1WEM2` |
| Relay work         | `work_01M41GY71M4ZMWJX3DNFMJA9PK`   | `work_01M41KQT1VN31JP02FGK5YQZ2R`   |
| Session            | `01M41GY76VPYKGB8MKSXQAT2MN`        | `01M41KQT6S63KH2RSTV30F0N8N`        |
| Returned action    | `01M41H2833ACHHV3DMVC78H008`        | `01M41KXY3TQWJJKMFSDA3AK8XD`        |

Both used runtime `lat_08d4fe1741e9b8d4229e02aa9008b836` (Mac Studio), the managed version
`0.1.0` daemon under `dev.williecubed.lattice-daemon`, and LM Studio `poolside/laguna-s-2.1`.
The original assignment's direct discovery request failed before submission; the following-minute
request accepted the same work and produced one persisted return. The current delegation records
`created_at=19:27:00.171Z` and `submitted_at=19:27:00.658Z` on October 3. The latter is the
submit pass’s supplied clock value, not measured network acceptance. The relay accepted the work
at `19:27:04.959Z` during the original dispatch pass. Its valid model response
at `19:28:31Z` was bracketed by successful lease renewals at approximately `19:28:08Z` and
`19:28:39Z`; result upload completed at `19:29:46.219Z`, and Docket recorded its proposal at
`19:30:20.445Z`. Creating that proposal traverses the authenticated sealed-result open path.
Exact historical lease IDs/expiry payloads and unseen HTTP attempt counts were not retained.

Live recovery checks independently reviewed:

- Stop the managed daemon, observe Offline and refused Retry, restart, then receive one exact
  `OFFLINE-RECOVERED-1003` response on the same selected device.
- Reset a send response after the canonical answer is visible: the answer remains, with no Retry,
  empty composer, and no second POST. This covers that observed response-loss timing.
- Send through the original task composer after persisted token expiry: receive exact
  `TOKEN-REFRESH-RECOVERED-1004`. Issuer rotation at October 4 `08:34:21.533Z` matches the same
  owner/connection credential persisted at `08:34:21.552Z` in audit `37189395397`; the earlier
  token expired October 3 `20:21:41.455Z`. No relink occurred. Decoded JWT metadata is not itself
  signature verification.

The September 30 503 interval contains a gateway five-second Auth token-check timeout. The same
Auth instance started at `02:38:18.062841Z`, listened at `02:38:23.583Z`, and passed startup at
`02:38:28.513Z`; its token-status request took 10.522 seconds. Provider evidence supports Auth
startup exceeding the gateway budget before Studio dispatch. The exact Docket trace join is
unavailable to the existing deployment identity. No expiry rejection was recorded and the valid
grant was preserved.

Safe receipts and screenshots are retained under
`/Users/williecubed/.codex/visualizations/2026/10/04/athena-remaining-proof/`, including production
and staging audit reports, provider timelines, and `expired-token-recovery.jpg`. Original task
screenshots remain in the October 3 `athena-immediate-dispatch` directory. Every acceptance slice
above received independent review.

### October 6 acceptance refresh

The existing fixed-target WIF audit completed on current main `f7183dec0`: staging run
`37577923468` and production run `37577952290`. Reports generated October 7 at 05:46/05:47 UTC
(October 6 locally) record serving revisions `docket-api-staging-00007-78v` and
`docket-api-00331-rsp`. Both production assignments still have exactly one delegation, action,
and returned-work activity, with proposed approval status and the original task backlog/unassigned.
The staging delegations remain canceled with null returned pointers and backlog/unassigned tasks.
The prior immutable rejection receipt establishes rejected action status, cleared keys, and zero
comments; the narrower refreshed audit does not independently read those fields.

The authenticated original review remains visible and links to its original task. Full screenshot
and reports are retained in
`/Users/williecubed/.codex/visualizations/2026/10/06/athena-acceptance-refresh/`.

Current main passed CI `37234597086` and Deploy main `37236455951`; earlier acceptance tooling
passed CI `37223301592` and Deploy main `37225021524` at `31cbc50c1`. Release success does not
close the two gates below. Staging's secret reference remains `docket-staging-resend-api-key:latest`;
that metadata alone cannot verify the prepared dedicated value is installed. At this earlier read-only checkpoint, the last recorded version-add
attempt was the October 4 denial; the fresh write attempt below supersedes it. These audits were read-only; local CLI and Studio Cloud
Console require reauthentication. No grant, approval, provider key, or IAM authority was changed.

### Local two-process runtime receipt (October 6)

The unchanged Lovelace HTTP relay and PostgreSQL durable adapter at
`f900d18e0a148cff0f0af5f326925f66d6ff2462` passed an isolated real-process proof. Two OS
processes shared PostgreSQL 18.6. Concurrent duplicate submission retained one work item; after
hard restarts, competing polls granted one claimant, the live lease prevented redelivery, and
one terminal result remained durable. The receipt, harness, process IDs, and source hashes are
in `/Users/williecubed/.codex/visualizations/2026/10/06/relay-runtime-proof/`. Independent review
found no actionable findings for this bounded scope. All probe processes stopped.

This is local implementation runtime evidence with opaque synthetic payloads and local authorization.
It does not verify the deployed topology, database restart, lease-expiry recovery, cutover, encryption,
or Studio inference. Concurrent requests were issued once without deterministic overlap instrumentation.

### Fresh staging write attempt (October 6)

Existing workflow `37579271109` retried the prepared key using the same WIF identity and existing
named staging secret. Secret version creation again returned `permission_denied`; the report records
`secretVersion: null`. No binding changed. The exact two synthetic fixtures are reconfirmed rejected
and canceled, with keys/returns cleared, task fields unchanged, and zero comments. Production stability
was verified. The temporary GitHub transport secret was removed and its absence verified. Receipt:
`/Users/williecubed/.codex/visualizations/2026/10/06/staging-mail-retry/report.json`.

October 6 authenticated staging installation: the user-confirmed Hypertext Studio Cloud Console session stored the prepared sending-only key as enabled version `2` of `docket-staging-resend-api-key`. Only `RESEND_API_KEY` changed from `latest` to `2`; `CRON_SECRET:2`, the image, and other configuration were preserved. Healthy revision `docket-api-staging-00008-4qv` receives 100% of traffic. Read-only WIF run `37581039553` independently confirms that serving revision and pinned binding. Production runs `37580719642` before and `37581003425` after have identical runtime revision/binding metadata (`docket-api-00331-rsp`). The two exact synthetic proposals remain rejected as verified by `37579271109`. Safe receipt and full screenshots: `/Users/williecubed/.codex/visualizations/2026/10/06/staging-mail-installed/`. This supersedes the earlier unmounted-key blocker; the WIF identity's write denial remains historical and IAM was not expanded. Direct entry provenance establishes the stored dedicated key; no secret payload equality re-read or mail-delivery canary was performed.

### Remaining gates

- Deployed relay two-instance/restart acceptance: the local real-process receipt above establishes
  implementation behavior, superseding the previous missing-runtime-receipt finding. The observed
  production signaling instance and unit doubles still do not verify deployment cutover or
  competing deployed instances. Keep that deployment gate open until its topology is verified.
