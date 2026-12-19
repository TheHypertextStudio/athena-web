#!/usr/bin/env bash
# Build and start one server of the stack `playwright.config.ts` runs for self-hosted acceptance.
#
# Playwright's `webServer` calls this with the environment `e2e/acceptance-stack.ts` chose, and
# kills the process group when the run ends. dotenv-cli leaves variables that are already set
# alone, so `.env.local` only fills in what that environment does not name.
#
# Usage: acceptance-stack.sh api|web
set -euo pipefail

WEB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPO_ROOT="$(cd "${WEB_ROOT}/../.." && pwd)"

case "${1:-}" in
  api)
    cd "${REPO_ROOT}"
    # The API runs from source, and a production NODE_ENV makes it demand the Git revision that
    # only its bundled runtime carries.
    unset NODE_ENV
    # Each run starts from an empty database. Only a directory under .data/ is ever removed.
    database_dir="${DATABASE_URL#pglite://}"
    if [[ "${database_dir}" != .data/* || "${database_dir}" == *..* ]]; then
      echo "acceptance-stack: DATABASE_URL must be a pglite:// path under .data/." >&2
      exit 64
    fi
    if [[ -d "${database_dir}" ]]; then
      rm -r -- "${database_dir}"
    fi
    pnpm exec dotenv -e .env.local -- pnpm --filter @docket/db db:migrate
    exec pnpm exec dotenv -e .env.local -- pnpm --filter @docket/api exec tsx src/server.ts
    ;;
  web)
    cd "${WEB_ROOT}"
    # The pipeline's own build inlined its deployment's public origins into the bundle, so the
    # browser needs a build of its own for the loopback origins.
    pnpm exec dotenv -e ../../.env.local -- pnpm run build
    standalone="${WEB_ROOT}/.next/standalone/apps/web"
    mkdir -p "${standalone}/.next"
    cp -R .next/static "${standalone}/.next/static"
    cp -R public "${standalone}/public"
    cd "${standalone}"
    PORT="${DOCKET_WEB_PORT}" HOSTNAME=127.0.0.1 exec node server.js
    ;;
  *)
    echo 'Usage: acceptance-stack.sh api|web' >&2
    exit 64
    ;;
esac
