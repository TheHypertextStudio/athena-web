#!/usr/bin/env bash
# Stops a web-only release when the live API is missing code from the same commit.
#
# Usage: scripts/verify-web-only-release.sh <release-sha>
#
# Compares the commit the live API reports with the release, over the API and every workspace
# package it runs on. Needs full Git history and installed dependencies. Changes nothing.
set -euo pipefail

release_sha="${1:?Name the commit to release.}"
health_url="${API_HEALTH_URL:-https://api.clearthedocket.com/v1/health}"

live_sha="$(curl --fail --silent --show-error --max-time 20 --dump-header - --output /dev/null "$health_url" |
  tr -d '\r' | awk -F': ' 'tolower($1) == "docket-revision" { print $2 }')"
if [[ ! "$live_sha" =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "$live_sha^{commit}"; then
  echo "::error::The live API does not name a known commit: '$live_sha'."
  exit 1
fi

directories="$(pnpm --filter-prod '@docket/api...' list --depth -1 --json | node -e '
  const { relative } = require("node:path");
  const packages = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (!packages.some(({ name }) => name === "@docket/api")) throw new Error("API not found");
  for (const { path } of packages) console.log(relative(process.cwd(), path));
')"
mapfile -t paths <<<"$directories"

changed="$(git diff --name-only "$live_sha" "$release_sha" -- "${paths[@]}" pnpm-lock.yaml \
  ':(exclude,glob)**/tests/**' ':(exclude,glob)**/*.md')"
if [[ -n "$changed" ]]; then
  echo "::error::The live API ($live_sha) lacks changes in this commit. Release the API with the web app."
  printf '%s\n' "$changed"
  exit 1
fi
echo "The live API ($live_sha) already runs this commit's API code."
