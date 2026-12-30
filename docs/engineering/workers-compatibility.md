# Docket Workers operations

## Setup and native commands

Use `./bootstrap worktree prepare` and the pinned Node, pnpm, Next, OpenNext,
`cf` and Wrangler packages. See the [web README](../../apps/web/README.md) for the
public build inputs and environment configuration.

```sh
pnpm exec turbo run build:worker --filter=@docket/web --concurrency=1
pnpm --dir apps/web preview:worker staging
```

Turbo owns the monorepo prerequisites. The application builds Next with
webpack, its existing service worker and official OpenNext output. Native
preview populates its local cache and starts `cf dev`. Keep backend-dependent
local acceptance separate from provider staging.

Both `apps/web` and `apps/admin` stay on `next build --webpack` for
`build:worker` until Next.js and OpenNext deduplicate Turbopack SSR chunks for
Cloudflare Workers. On Next.js 16.3.8 with `@opennextjs/cloudflare` 1.20.10,
excluding `mermaid`, `maplibre-gl`, and `pdfjs-dist` via
`turbopack.resolveAlias` still emits 1,669 SSR chunks (22.74 MiB) with
cross-route duplication (`zod` v4 3×, `[turbopack]_runtime.js` 2×, identical
308 KiB chunks 3×), producing a 29.15 MiB `handler.mjs`, a 45,361 KiB raw /
9,650 KiB gzip Worker upload, and a 64,128 KiB `worker.js.map` that exceeds
Cloudflare's 61,440 KiB (60 MiB) `[10021]` sourcemap cap. The webpack build
stays at 39,351 KiB raw, 5,849 KiB gzip, and 54,338 KiB sourcemap.

`apps/web/hosting/cloudflare.config.ts` declares the Worker, and `deployments.ts`
beside it holds what differs between environments: the name, the cache bucket and
the public routing inputs. OpenNext cannot read that format yet, so
`scripts/open-next-worker.ts` restates what it needs for each command. The
admin console in `apps/admin` works the same way. OpenNext owns `.open-next`
modules, assets and cache seeds. The application Worker preserves API/auth
forwarding, request-local host configuration, streaming/cookies and image TTL.
Use `cf` for deployment and for Cloudflare account and resource administration;
it runs the pinned Wrangler underneath.

## Protected staging

The frontend is `https://docket-staging.hypertext.studio`, using
`docket-web-staging` and `docket-web-staging-cache`. Its API remains the separate
`docket-api-staging` Cloud Run service. Match the API's web origin, trusted
origins/hosts and passkey RP to the frontend; keep the API/auth origin unchanged
and cookies host-only through the same-origin Worker gateway. See
[deployment](deployment.md#lattice-staging-boundary) for OAuth, Lattice,
data-isolation and credential-reenrollment requirements.

Keep the staging host protected by the Studio staff Access policy. Create a
separate self-hosted Access application for
`docket-staging.hypertext.studio/.well-known/lattice-client.json`, with a Bypass
policy including Everyone, so Lovelace can discover this public client document.
Use that file path without a wildcard. Access paths also cover descendants,
so protect `docket-staging.hypertext.studio/.well-known/lattice-client.json/*`
with a second application using the existing staff policy. Verify anonymous
metadata returns JSON with the staging client ID and staging API callback,
while the root, sign-in, adjacent paths and metadata descendants require
Access. Reversal removes these two metadata applications; retain the main
staff application and its policy.

The manual **Deploy Workers staging** workflow requires successful ordinary CI
for the exact main commit, a protected staging environment and a fresh main-ref
check immediately before deployment. Jobs are serialized. It builds fresh
staging output from the public inputs in `deployments.ts`; source publication
does not directly deploy this frontend.

Its Worker credential is limited to the staging Worker, and its S3 object
credentials are limited to the staging cache bucket. The native command is:

```sh
pnpm --dir apps/web deploy:worker staging --rclone
```

The protected environment supplies `CLOUDFLARE_API_TOKEN`, `CF_ACCOUNT_ID`,
`CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
`RCLONE_S3_NO_CHECK_BUCKET=true`. OpenNext populates the selected cache, then
`cf deploy` publishes the Worker. The script never lets `cf` create missing
resources, so they must already exist.
The optional `rclone.js` peer downloads its native executable separately from
the npm lock. Keep deployment dotenv files absent; OpenNext still
reads them.

## Local application acceptance

Use the existing disposable backend/database/browser runner:

```sh
DOCS_MINTLIFY_ORIGIN=https://docket.mintlify.dev \
RELEASE_WEB_RUNTIME=workers RELEASE_ENV_FILE=/dev/null pnpm test:release
```

The documentation origin matches the existing core-screen CI setting. Supply the same public
input for the Node reference run: `DOCS_MINTLIFY_ORIGIN=https://docket.mintlify.dev pnpm test:release`.

It owns PostgreSQL, migrations, synthetic accounts, processes and cleanup.
It previews the `acceptance` deployment, which alone permits fetches from this
machine. Every other deployment retains `global_fetch_strictly_public`.
The ordinary Node branch remains the reference. Do not introduce a second
stack, archive, lifecycle runner, identity endpoint or cache uploader.

## Production and recovery

The production frontend uses the declared Worker. The source declares the
production app/API, passkey and Publishing identities. Confirm actual managed
domain and route ownership, TLS, selected-version bindings, credentials and
recorded routing reversal before applying an approved change.
Use a fresh production build with matching public inputs, never staging output.
The Worker preserves the exact application's `www` alias as a permanent redirect
to its canonical HTTPS origin, retaining path and query. Preserve that hostname
with the frontend so canonicalization remains application-owned. Publishing,
API/admin and unrelated custom hosts retain their separate routing.

Fingerprint-addressed Next assets use the cache policy in `apps/web/public/_headers`.
OpenNext copies that declaration into `.open-next/assets`; preserve it when rebuilding and
publishing so `/_next/static/*` retains one-year immutable caching. Mutable public files
keep the platform's revalidation policy.

`deploy:worker` and `upload:worker` both write remote cache and
provider state. `deploy` serves the new version; `upload` alone does not accept
the application. Use native version/deployment history for code rollback and
retain independent managed-domain/DNS/route reversal steps. Vercel frontend
publication and its aliases are not recovery dependencies. Retain source and
build configuration for redeployment; use native rollback to an accepted previous
Worker version. No fixed observation or recovery window is required.

Accept real startup/runtime behavior, Images/cache and invalidation,
streaming/abort, private-viewer/logout, auth, docs/MCP and Publishing journeys
against the selected provider. The Node Proxy middleware adapter remains
experimental, so builds and dry runs cannot establish runtime parity. Keep
native/backend publishing and ordinary CI gates; frontend cutover approval
does not replace their existing release conditions.
