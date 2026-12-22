# Verifying UI in a worktree

**Everything you need already exists. Do not build your own dev stack, sign-in flow, or screenshot
harness.** This page is the whole procedure, in order, with the traps that make each step fail.

Read this before running a dev server from a worktree. An agent that skips it reliably spends an
hour rediscovering the same four environment problems and then hand-rolls tools that are already
committed here.

---

## The three commands

```bash
bash scripts/dev-stack.sh start
```

Brings the whole stack up on four adjacent HTTP ports with branch-prefixed hostnames. It bypasses
Portless completely and blocks until all four processes, the auth routes, API health, and OIDC
discovery answer `200`. It prints `READY` plus the exact env to export.

When launching through `exec_command`, use a persistent PTY and leave `read -r dev_stack_hold`
running after this command. The tool can clean up background descendants when its session exits,
even after the launcher prints `READY`. Run browser commands in separate sessions, stop the stack
with `scripts/dev-stack.sh stop`, then close the holding terminal.

For a configuration A/B check, stop and restart the whole stack between variants. Next's automatic
config restart retained the previous metadata-streaming behavior during a revert, so a hot reload
did not establish the baseline. The planning cold-load browser test checks the actual delivered
HTML, ready head metadata and the first activity interaction. Metadata resolves in the initial
head to avoid a competing hidden body sibling during hydration; ordinary page data still streams.
Async public metadata waits for its existing live lookup before the response begins.

If development filesystem caches exhaust local storage, stop the stack and remove only this
checkout's regenerable `apps/web/.next/dev/cache` and `apps/admin/.next/dev/cache` directories.
Restart the same stack with its optional low-disk setting:

```bash
DOCKET_DEV_DISABLE_CACHE=1 bash scripts/dev-stack.sh start
```

Both Next development servers keep their compiler cache in memory for that session. The database,
saved browser session, host/port topology, and production build cache are unaffected. Cold startup
may take longer after a restart. Without this flag, Next retains its normal filesystem-cache
behavior. See [Next's filesystem-cache configuration](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopackFileSystemCache).

**Each checkout gets its own port block, and this matters.** The primary checkout uses web `1355`,
API `1356`, admin `1357`, runner `1358`. A worktree hashes its git dir into a stride-4 block from
`1400` up, and probes forward if that block is taken. Read the ports off `dev-stack.sh env` rather
than assuming them; `DOCKET_DEV_PORT` still pins the range by hand.

The reason is that every host here is a `*.docket.localhost` name, and the whole `.localhost` TLD
resolves to `127.0.0.1`. The branch prefix decorates the _name_ and does nothing to the _address_.
When two worktrees shared port `1355`, whichever bound it first served both, so requests to
`b.docket.localhost:1355` reached worktree A's server — which rejected them against its own origin
allowlist, or answered from another migration's schema. The symptom looks exactly like an auth
regression or a broken config in your own branch, and one session lost an hour to that diagnosis
before the port was the answer.

PID and log files are scoped to a hash of the full checkout path, so same-named worktrees do not
share process state. Stop verifies the recorded process belongs to this checkout before signalling
it, including forced cleanup. Old basename-only PID files are ignored; do not use one to identify
a supervisor. Stop needs a system SHA-256 tool, but does not need Node or installed dependencies.

`status` now refuses to report healthy unless the process listening on the web port has a working
directory inside this checkout, and prints the foreign listener's pid and cwd when it does not. If
you see that message, stop the other stack or set `DOCKET_DEV_PORT`; do not trust anything you
verified against those URLs beforehand.

---

## One resolver owns every host and port

**`@docket/dev-topology` decides which hostnames and ports a checkout serves. Do not write a dev
host, a port, or a list of host-bearing variables anywhere else.**

That knowledge used to live in five files at once — the checked-in `.env.local`,
`scripts/portless-env.ts`, `apps/api/src/dev-env.ts`, `scripts/dev-stack.sh`, and
`.claude/launch.json` — each with its own hand-written list of the variables that name a host. Two
of those lists had already drifted: the copy in `apps/api/src/dev-env.ts` was missing
`MCP_ISSUER_URL`, `MCP_RESOURCE_URL`, `MCP_ALLOWED_ORIGINS` and `OIDC_LOGIN_PAGE_URL`, so a
restarted API in a worktree issued MCP tokens for the canonical origin and sent OIDC logins to
another checkout's sign-in page. `ADMIN_URL` existed in one topology and not the others, so the
admin-origin check failed closed under `pnpm dev` and passed under `dev-stack.sh`.

A drifted list never fails as a configuration error. It fails as `Invalid origin`, as a
`Set-Cookie` the browser drops silently, as a passkey `CHALLENGE_NOT_FOUND`, or as a 404 on a route
that exists — later, in a different subsystem, and reliably misdiagnosed as an auth bug.

Two modes consume the one resolver:

| Mode               | Entry point            | How it gets addresses                                                         |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------- |
| **Portless**       | `pnpm dev`             | Portless assigns a host and free port; the launcher corrects the env to match |
| **Explicit ports** | `scripts/dev-stack.sh` | The resolver derives a port block from the checkout; no proxy in the path     |

`repo-tests/tooling/dev-topology-ownership.test.ts` fails the build when a sixth copy appears.

### The launchers refuse to start on a contradiction

`scripts/portless-env.ts` and `apps/api/src/dev-env.ts` run a consistency check after correcting
the environment, and **exit rather than starting the app** when the values still describe more than
one stack. The message names the two variables that disagree and the symptom their disagreement
produces. Starting anyway is what turned a one-line configuration problem into an afternoon.

### `pnpm dev:doctor`

```bash
pnpm dev:doctor
```

Prints this checkout's hosts and ports for both modes, names any process from another checkout
holding a port in this block (with its pid and cwd), and reports whether the environment a launcher
would produce is coherent. Run this first when something host-related is not working — it is the
answer to "why is this env variable wrong" that used to take an afternoon of reading auth logs.

```bash
eval "$(bash scripts/dev-stack.sh env)"
```

Exports `APP_URL`, `API_URL`, and `PASSKEY_RP_ID` for this worktree's branch. Every command below
reads them. Do not hardcode a hostname — the prefix comes from the git branch, so it differs per
worktree.

```bash
cd apps/web
APP_URL="$APP_URL" PASSKEY_RP_ID="$PASSKEY_RP_ID" \
  pnpm exec tsx e2e/tools/dev-session.ts --label=<what-you-are-auditing> \
  --out=playwright/.auth/<name>.json
```

Signs up a throwaway account through the real passkey ceremony using a CDP virtual authenticator,
and writes a Playwright `storageState` plus a `<name>.json.meta.json` carrying `email`, `orgId`, and
`baseURL`. **This is how you get an authenticated session.** There is no password to type around,
and an agent must never enter credentials.

Requires `APP_MODE=local` (already set in the committed `.env.local`) so `/sign-up/request-code`
echoes the verification code in-band.

---

## Screenshots

```bash
cd apps/web
APP_URL="$APP_URL" pnpm exec tsx e2e/tools/capture-shots.ts \
  --session=playwright/.auth/<name>.json --out=.data/design-review/<date> /today /orgs/:orgId/agents
```

Captures the standard shot set — 1440×900 and 390×844, light and dark — for every route given, and
runs a 320px horizontal-overflow check. `:orgId` and `:sharedOrgId` in a route are substituted from
the session; the shared workspace is created through the session if it does not exist yet.

Do not write your own Playwright screenshot script. This one already handles cold-route compilation,
theme emulation, the settled-page check, and the overflow assertion.

For product images that need sharper crops, add `--pixel-ratio=2` (or `3`). This increases output pixels while preserving the same logical responsive viewport; ordinary captures default to `1`.

For a contextual surface, pass `--click-button="Identity: Sam Rivera"` with a literal route.
The tool opens that exact accessible button before each frame. This captures the open surface;
its owning interaction tests must still verify editing and persistence.

For a saved composer draft, use `/drafts --click-row="Draft title"` to reopen its row, then
`--click-after="Review included work"` to capture the populated child review. Drafts must be seeded
through the authenticated draft API; each frame reopens the same saved input.

For a full craft review rather than raw captures, use the `design-review` skill
(`.claude/skills/design-review/`), which consumes exactly this shot set.

### Named interaction states

For a full flow, use the same screenshot command with a private JSON scenario list:

```bash
APP_URL="$APP_URL" API_URL="$API_URL" pnpm exec tsx e2e/tools/capture-shots.ts \
  --session=playwright/.auth/<name>.json --scenarios=<private-state-list.json> \
  --out=<private-capture-directory> --records=<private-receipts.jsonl> \
  --frame-limit=4 --continue-on-error
```

The first four frames are desktop and phone in both themes; omit `--frame-limit` for all eight.
Each scenario has a unique `id`, a local `route`, ordered `actions` and an optional `ready` target.

For accessibility and account-state review, `textScale: 2` applies an actual 200% root text size
before the document renders. `virtualAuthenticator: true` uses the same local WebAuthn helper as
`dev-session.ts`, allowing a task-owned account to complete a real local registration ceremony.
`credentialResponse: "cancel"` instead supplies a controlled browser cancellation. Label controlled
account reads, cancellation, and transport faults as simulations; they prove rendered recovery,
not social-provider login or a real device's credential UI. Never delete or copy a person's
credentials to reach an onboarding branch.
Targets use one of `role`/`name`, `label`, `text`, `testId` or `selector`; `exact` defaults to true.
Actions include `click`, `fill` (`value`), `select` (`value`), `press` (`key`), `check` (`checked`),
`scroll` (centers the actual target), `reload`, `drag` and `wait`. Clicks accept optional keyboard
`modifiers`, a mouse `button` and a relative `position`; drags declare `source`/`target` locators and
optional relative positions. A post-render `request` action uses the same guarded local API origin
as per-frame fixtures, allowing real remote-update presentation to be captured. Native control labels can include their option text: choose a precise accessible
role or an appropriately scoped partial label rather than assuming the visible label is its full name.

```json
[
  {
    "id": "new-definition-private-draft",
    "route": "/orgs/:orgId/work-templates/new",
    "actions": [
      { "action": "fill", "target": { "label": "Template name" }, "value": "Volunteer onboarding" },
      { "action": "click", "target": { "role": "button", "name": "Draft privacy · Only you" } }
    ],
    "ready": { "role": "combobox", "name": "Draft visible to", "exact": false }
  }
]
```

Controlled request `mocks` can hold a matching local request or return an explicit status/JSON body.
Label those scenarios as simulations and use `allowState: "loading"` or `"error"` when intentionally
capturing an unresolved or failed state. A mock specifies `url`, `method`, and either `hold: true` or
`response: { status, json }`; optional `skip` and `times` select a later request in a real journey.
These frames demonstrate application presentation, not provider outcomes or permission enforcement.

The capture command waits for running finite entrance animations before taking the frame. It
preserves paused, scroll-driven header animations and does not wait for infinite loading loops.
Uncaught page errors reject a frame rather than admitting a recovered error screen.
Still choose a content-specific readiness target: an open dialog can be ready before its requested
error, review result or saved state arrives.

For transient outcomes, `fixtureRequests` create independent local records before each frame using
`API_URL`. Each request declares `url`, `method`, optional `body` and a `saveAs` name; scalar response
properties such as `{{plan.id}}` may appear in subsequent requests, the route or actions. Requests
must use the existing authenticated canonical APIs. Never put credentials in scenario files.

With `--continue-on-error`, the first failed frame skips that state's remaining frames and records
its error in `failures.jsonl` (or `--failures=<path>`). Diagnostic PNG/text files live under `failures/`
and must not be counted as successful state captures. The command exits unsuccessfully after the
batch if any state failed; repair and replay missing frames before claiming complete coverage.

The `dialog` action arms acceptance/dismissal of the next browser-owned dialog. Page screenshots
cannot include native browser chrome such as the leave-page warning; they show the resulting app
state. Record that limitation or capture the real browser window separately. Do not fabricate an
application dialog to represent it. The existing planner-entry setup also covers the template overview
so the automatic daily-planning announcement does not replace an unrelated capture mid-journey.

## Driving the page in the Browser pane

`.claude/launch.json` has one entry, `docket-stack`, and it runs `dev-stack.sh start`. The two
entries it replaced each declared their own hosts — one of them set a _prefixed_ passkey
relying-party id, which excludes the sibling API host and breaks the ceremony, and the other moved
the whole stack to `localhost:4000/4001` with the cookie domain blanked.

Start the stack, then point the Browser pane at the origin it prints:

```
preview_start { url: "<APP_URL>" }
```

`preview_start` takes a plain `url`, so no launch-config entry is needed and no second server gets
started.

---

## Seeding data

A fresh `dev-session.ts` account is **empty**. Screenshots of it only ever show empty states, which
is not coverage. Seed through the API with the session cookie:

```js
const state = JSON.parse(readFileSync(`${STATE}`, "utf8"));
const orgId = JSON.parse(readFileSync(`${STATE}.meta.json`, "utf8")).orgId;
const cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
// then POST /v1/orgs/:orgId/projects, /tasks, /v1/daily-plan … with { cookie, origin: APP_URL }
```

Three things that will bite:

- **`teamId` is required on a task.** Read it from `GET /v1/orgs/:orgId/teams` first.
- **The assignee is an `actorId`, not a user id**, and it comes from `GET /v1/orgs/:orgId/members`
  as the `actorId` field — the roster rows have no `id`. Several Hub queries (`needsAttention.blocked`
  among them) only match tasks assigned to the caller, so an unassigned seed produces an empty
  section and looks like a bug in the page.
- **Use the Hub's date, not UTC.** `new Date().toISOString().slice(0, 10)` is the UTC day. After
  ~16:00 US Pacific that is already tomorrow, so every `daily-plan` row lands on a date the page is
  not showing and the plan renders empty. Read the timezone from `GET /v1/hub/preferences` and
  format with `toLocaleDateString('en-CA', { timeZone })`.

The API stamps creation and update times with the real clock, so a seed written for a fixed demo
day still shows "Created" dates and activity from the day it ran. When the capture pins the browser
clock to a past day, finish the seed with `POST /internal/demo/orgs/:orgId/backdate` and a body of
`{ startAt, endAt }`, both ISO instants before the workspace was created. The route maps every
timestamp the workspace's rows received between the workspace's creation and the call onto that
window, in order, and leaves dates outside that stretch (due dates, plan blocks, expiries) alone.
The caller must be an owner of the workspace. The API registers the route only when `APP_MODE` is
`local` or `test`. `apps/web/e2e/tools/collateral-seed.ts` shows the call.

Collateral captures show the signed-in account's name and email in the sidebar, so create the
collateral account with the persona the seed is written for:
`dev-session.ts --label=northline --name="Jordan Ellis" --email=jordan@northline.example.com`.
Without `--name` and `--email` the sidebar shows a throwaway `label+timestamp` address. Sign-up
refuses the bare `.example` top-level domain, so use a subdomain of `example.com`.

Locally Athena runs against a scripted model inside the request that starts it, so no public route
leaves Athena working on a task. To capture Athena mid-task, call
`POST /internal/demo/orgs/:orgId/athena-work` with `{ taskId, prompt, startedAt, steps: [{ at, text }] }`
before the backdate. It opens the session through the same dispatcher the companion uses, links it
to the task, writes the request and Athena's notes at those demo instants, and leaves it `running`.
It has the same gate and owner check as the backdate route.

Add `waitingOn` to leave Athena stopped on the person instead. `{ kind: 'approval', at, tool, summary,
input }` proposes a change, and approving it runs the real tool. `{ kind: 'question', at, question,
actionSummary, options }` asks something. The Northline seed stages both.

---

## Opening any screen and playing a flow

A flow is a list of steps a person takes, in [`flows/`](../../flows). Docket for Android has the same
files and plays them on a phone. The format is defined in product-standards' `docs/app-control.md`.

```bash
pnpm --filter @docket/web exec playwright test e2e/flows/flows.spec.ts    # every flow
pnpm --filter @docket/web test:screens                                    # every screen
```

- **Controls** are named in `apps/web/src/lib/controls.ts` and carry the name as `data-testid`. Name
  the thing and its purpose, such as `request.approve`, because Android can show the same thing on
  another screen. Changing a name breaks the flows that use it on both platforms.
- **Screens** are named in `apps/web/e2e/flows/screens.ts`. A new `page.tsx` fails
  `screens.spec.ts` until it has a name there, or a reason it isn't opened. `request:release-notes`
  opens one item of a screen that shows many.
- **Content** is the Northline workspace. Each flow signs up its own account and seeds it, because a
  flow really changes the workspace it runs in.

`test:screens` opens every screen, and fails when one doesn't load, throws, scrolls sideways or has a
control a screen reader can't name. It saves a picture of each in light and dark under
`apps/web/test-results/screens`. It takes about ten minutes on a development server, so it runs on
demand. The flows run in the release acceptance suite, on the Studio's own runners. They add about a
minute to each push to `main`, most of it signing up and seeding.

---

## The database is shared with the API test suite

`.env.local` sets `DATABASE_URL=pglite://.data/docket` — a **file-backed** database that the dev
stack and `@docket/api`'s vitest suite both read.

**Seeding dev data breaks API tests.** They assert on list contents, and your seeded projects and
tasks are in the same tables. If `apps/api` tests fail on counts or list membership right after you
seeded, that is why.

```bash
pnpm db:reset   # then re-run the tests before concluding anything about them
```

Run this before trusting `pnpm test`, and re-run failing API tests after resetting to tell a real
failure from your own fixtures.

---

## When something will not start

| Symptom                                                                  | Cause                                                                                                                  | Fix                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Another next dev server is already running`                             | A `next dev` survived the stop and holds `.next/dev`'s lock                                                            | The message names the PID — `kill <pid>`, then `rm -r apps/web/.next/dev`             |
| Opaque TLS `EPROTO` / `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` on auth calls | Talking to the optional Portless `:443` HTTPS aliases                                                                  | Use the HTTP origin printed by `dev-stack.sh`                                         |
| A request hangs and every registered route later returns 404             | The optional shared Portless proxy wedged under concurrent Next client-chunk requests                                  | Stop using the proxy for acceptance; `dev-stack.sh` addresses each process directly   |
| Passkey ceremony fails with `CHALLENGE_NOT_FOUND`                        | `BETTER_AUTH_COOKIE_DOMAIN` does not cover the origin being driven                                                     | `dev-stack.sh`'s topology is consistent by construction; do not hand-roll the origins |
| `dev-session.ts` times out waiting for `#name`                           | `next dev` compiles a route on first request, and the cold compile outruns the tool's own timeout                      | `curl` the route once to warm it, then re-run                                         |
| `Invalid origin`, an unexpected 404, or data from work you never did     | Another checkout's stack is answering this one's URLs — every `*.docket.localhost` host is `127.0.0.1`                 | `pnpm dev:doctor` names the foreign pid and cwd; stop it or set `DOCKET_DEV_PORT`     |
| A launcher exits printing two variables that disagree                    | The environment describes more than one stack; the check refuses to start the app on it                                | Fix the named variable — the message says which symptom it would have caused          |
| Two worktrees' runners fight, or one answers the other's Athena runs     | `wrangler dev --local` binds `8787` in every checkout                                                                  | Fixed: `apps/runner`'s dev script takes its port from the resolver                    |
| Env overrides silently ignored                                           | `dotenv-cli`'s `-o/--override` makes the **file** win over the environment — the opposite of what the flag sounds like | Put exports inside the child: `dotenv -e .env.local -- bash -c 'export FOO=…; …'`     |

## What not to do

- Do not run `pnpm dev` directly for automated verification; it depends on the optional privileged
  Portless `:443` proxy and can fail independently of a healthy Docket process.
- Do not add a launch-config entry, script, or `.env` file to work around any of the above. Every
  one of these problems is already solved by `dev-stack.sh`; a second path is a second thing to keep
  correct.
- Do not write a screenshot script. Use `capture-shots.ts`.
- Do not use `pkill` on an unqualified pattern to clean up. `dev-stack.sh stop` scopes it, and a
  stray `next dev` should be killed by the PID its own error message prints.

## Reviewer demo sign-in

Reviewer access uses a private operator-supplied link on the real `/sign-in?demo=<slug>` page. Its URL fragment carries the designated email and a random 256-bit bearer credential. The page removes the fragment from browser history and exchanges it through `POST /api/auth/sign-in/demo-link` for a normal session. Reviewers reach their existing workspace immediately: there is no password, inbox access, code entry, registration or onboarding. The link remains reusable for repeat reviews until its credential is rotated or access is disabled.

The database stores only a SHA-256 digest bound to the email and slug. Every exchange checks the exact credential, active/unexpired demo and workspace, allow-listed email, active workspace membership and the `demo_sign_in` kill switch. Invalid credentials share one generic failure. Existing sessions retain the normal session lifecycle. Keep the complete link private, including in review submission instructions; never commit it or put it in logs. A bare demo slug or email grants no access.

Run the existing dev stack procedure under the disk guard. Export its resolved `APP_URL` before seeding, then choose a new absolute private output path:

```bash
eval "$(bash scripts/dev-stack.sh env)"
export APP_URL
pnpm db:reset
pnpm exec dotenv -e .env.local -- pnpm --filter @docket/api exec tsx scripts/seed-demo.ts openai-review "OpenAI review" mcp-review@theaicompany.org "OpenAI review workspace" /tmp/docket-reviewer-link.txt
pnpm exec dotenv -e .env.local -- pnpm --filter @docket/api exec tsx scripts/seed-demo.ts other-review "Other review" other-review@example.com "Other review workspace" /tmp/docket-other-review-link.txt
```

The seed defaults to local mode and refuses mismatched targets, duplicate slugs, existing reviewer accounts and existing output files. Hosted provisioning requires `--target staging` or `--target production`, the same `APP_MODE` and `DEMO_PROVISION_TARGET`, a PostgreSQL URL supplied from the correct service’s Secret Manager binding, and the canonical HTTPS `APP_URL`. Local mode continues to require PGlite and a local origin. It creates the reviewer and hub, an owned shared workspace with normal roles/team/statuses, four assigned sample tasks, complimentary Pro access, the shared `demo_workspace` association and the credential digest. It writes the full link to the new file with mode `0600` and prints only the file location. Use the actual reviewer email provided by the reviewing platform.

With the stack ready and `APP_URL` and `API_URL` exported, run the real browser journey:

```bash
cd apps/web
DEMO_REVIEW_LINK_FILE=/tmp/docket-reviewer-link.txt DEMO_OTHER_LINK_FILE=/tmp/docket-other-review-link.txt pnpm exec playwright test e2e/auth/demo-sign-in.spec.ts
```

Reviewer protection is independent of the private link. PostgreSQL serializes shared workspace budgets across instances, IPs, browser sessions, OAuth tokens and registered MCP agents:

| Resource                                                        | Per minute        | Per day |
| --------------------------------------------------------------- | ----------------- | ------- |
| Link exchanges                                                  | 10                | 60      |
| Authenticated requests                                          | 120               | 2,000   |
| Work operation units, including MCP calls and bulk array items  | 30                | 250     |
| Actual model turns, including voice and automatic continuations | 3                 | 12      |
| Export/import/sync/voice requests                               | 3                 | 12      |
| Uploaded request bytes                                          | 1 MiB per request | 20 MiB  |

Three distributed stream slots are shared across the account; connections close after 60 seconds and crash-recovery leases expire after 90 seconds. Rejections return HTTP 429 with `Retry-After` before work dispatch. The ordinary auth IP limiter remains in place, magic-link request bodies are capped at 4 KiB, and MCP has a general 8 MiB ceiling. Reviewer accounts cannot create/delete workspaces, delete their account, or change authentication credentials. Removing membership does not turn a listed reviewer into an unmetered ordinary account. Reviewer counters live in their own table so authentication cleanup cannot reset daily allowances. Direct browser Realtime credentials are refused for reviewers; text and phone responders remain subject to actual model-turn admission. Normal accounts retain existing limits.

The second seed is only a local account-switching fixture. The browser test first signs into that account, then opens the reviewer link with that existing session, with cleared cookies, and while already signed in as the reviewer. Each visit verifies the designated reviewer identity and a scrubbed URL fragment. It also checks the four seeded tasks and verifies their titles render in My work. No code echo or mail provider is involved. Capture normal sign-in and the link loading/incomplete/error states with `capture-shots.ts` in both themes and standard widths. Stop the stack and run `pnpm db:reset` when finished so API tests see an empty dev database. Hosted provisioning requires separate staging and production verification; actual platform review acceptance remains a separate check.

Per-person provisioning, scheduled reset/expiry, source-workspace copying and demo management screens are deferred. The seed creates sample work directly; it does not implement those operations.
