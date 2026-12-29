#!/usr/bin/env bash
# Read-only, idempotent checklist helper for Docket's Slack App Directory launch.
# Verifies manifest structure, icon dimensions, repo readiness, and env var presence
# (never prints secret values) and walks through the numbered operator steps.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="${REPO_ROOT}/infra/slack/docket-app-manifest.yaml"
ICON="${REPO_ROOT}/apps/web/public/icons/icon-512.png"
DOCS_JSON="${REPO_ROOT}/apps/docs/docs.json"
DOCS_PAGE="${REPO_ROOT}/apps/docs/guides/manage/slack.mdx"
ORGS_ROUTE="${REPO_ROOT}/apps/api/src/routes/orgs.ts"
DEPLOY_WORKFLOW="${REPO_ROOT}/.github/workflows/deploy.yml"

NON_INTERACTIVE=0
ENV_FILE=""
API_HOST="api.clearthedocket.com"
WEB_HOST="clearthedocket.com"

usage() {
  cat << 'EOF'
Usage: scripts/slack-app-directory-checklist.sh [options]

Read-only verification and operator walkthrough for the Slack App Directory launch.
Never modifies files, calls mutating APIs, or prints secret values.

Options:
  --non-interactive   Print all checks and steps without waiting for Enter.
  --env-file PATH     Check Slack env var presence in PATH (key names only).
  --api-host HOST     Expected API host (default: api.clearthedocket.com).
  --web-host HOST     Expected web host (default: clearthedocket.com).
  -h, --help          Show this help text.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --non-interactive)
      NON_INTERACTIVE=1
      shift
      ;;
    --env-file)
      [[ $# -ge 2 ]] || {
        echo "Error: --env-file requires a path" >&2
        exit 2
      }
      ENV_FILE="$2"
      shift 2
      ;;
    --api-host)
      [[ $# -ge 2 ]] || {
        echo "Error: --api-host requires a hostname" >&2
        exit 2
      }
      API_HOST="$2"
      shift 2
      ;;
    --web-host)
      [[ $# -ge 2 ]] || {
        echo "Error: --web-host requires a hostname" >&2
        exit 2
      }
      WEB_HOST="$2"
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  printf '  [PASS] %s\n' "$1"
}

warn() {
  WARN_COUNT=$((WARN_COUNT + 1))
  printf '  [WARN] %s\n' "$1"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf '  [FAIL] %s\n' "$1"
}

pause_if_interactive() {
  if [[ "$NON_INTERACTIVE" -eq 0 && -t 0 ]]; then
    printf '  Press Enter to continue to the next step... '
    read -r _
  fi
}

echo "Docket Slack App Directory Launch Checklist"
echo "Target release: January 31, 2027 (submit 5-10 business days early)"
echo "API host: ${API_HOST} | Web host: ${WEB_HOST}"
echo

echo "=== Check 1: Slack app manifest ==="
if [[ -f "$MANIFEST" ]]; then
  pass "Manifest exists: infra/slack/docket-app-manifest.yaml"
  for token in \
    "display_information:" \
    "callback_id: docket_quick_capture" \
    "command: /docket" \
    "request_url: https://<api-host>/internal/ingest/slack" \
    "https://<api-host>/internal/integrations/slack/callback" \
    "https://<api-host>/internal/integrations/slack/interactions" \
    "https://<api-host>/internal/integrations/slack/commands" \
    "token_rotation_enabled: false" \
    "tokens_revoked" \
    "app_uninstalled"; do
    if grep -Fq "$token" "$MANIFEST"; then
      pass "Manifest contains: ${token}"
    else
      fail "Manifest missing expected entry: ${token}"
    fi
  done
  if grep -Eq '^[[:space:]]*-[[:space:]]*assistant:write' "$MANIFEST"; then
    fail "Phase 4 scope assistant:write must stay disabled in Phases 1-3"
  else
    pass "Phase 4 Athena scope assistant:write is not active"
  fi
else
  fail "Manifest missing: ${MANIFEST}"
fi
echo

echo "=== Check 2: App icon asset ==="
if [[ -f "$ICON" ]]; then
  if command -v python3 > /dev/null 2>&1; then
    DIMS="$(
      python3 - "$ICON" << 'PY'
import struct, sys
with open(sys.argv[1], 'rb') as f:
    sig = f.read(8)
    if sig != b'\x89PNG\r\n\x1a\n':
        print("NOT_PNG")
        sys.exit(0)
    f.read(8)  # length + IHDR
    w, h = struct.unpack('>II', f.read(8))
    print(f"{w}x{h}")
PY
    )"
    if [[ "$DIMS" == "NOT_PNG" ]]; then
      fail "Icon is not a valid PNG: ${ICON}"
    else
      W="${DIMS%x*}"
      H="${DIMS#*x}"
      if [[ "$W" -eq "$H" && "$W" -ge 512 && "$W" -le 2000 ]]; then
        pass "Icon apps/web/public/icons/icon-512.png is ${DIMS} PNG (within 512-2000px)"
      else
        fail "Icon dimensions ${DIMS} must be square between 512x512 and 2000x2000"
      fi
    fi
  else
    pass "Icon file exists (install python3 to verify pixel dimensions): apps/web/public/icons/icon-512.png"
  fi
else
  fail "Icon missing: ${ICON}"
fi
echo

echo "=== Check 3: Repository readiness ==="
if [[ -f "$DOCS_PAGE" ]]; then
  pass "Public Slack guide exists: apps/docs/guides/manage/slack.mdx"
else
  fail "Missing public Slack guide: apps/docs/guides/manage/slack.mdx"
fi

if [[ -f "$DOCS_JSON" ]] && grep -Fq '"guides/manage/slack"' "$DOCS_JSON"; then
  pass "docs.json links guides/manage/slack"
else
  fail "docs.json does not link guides/manage/slack"
fi

if [[ -f "$ORGS_ROUTE" ]] && grep -Fq "slackChannelBindingRoutes" "$ORGS_ROUTE"; then
  pass "slackChannelBindingRoutes is mounted in apps/api/src/routes/orgs.ts"
else
  warn "slackChannelBindingRoutes is NOT yet mounted in apps/api/src/routes/orgs.ts (pre-launch gate)"
fi

if [[ -f "$DEPLOY_WORKFLOW" ]] && grep -Fq "API_WARM_INSTANCE" "$DEPLOY_WORKFLOW"; then
  pass "deploy.yml supports API_WARM_INSTANCE for min-instances=1"
else
  warn "deploy.yml does not reference API_WARM_INSTANCE"
fi
echo

echo "=== Check 4: Environment variable presence (values never printed) ==="
env_var_status() {
  local key="$1"
  if [[ -n "${!key-}" ]]; then
    echo "SET_IN_ENV"
    return
  fi
  if [[ -n "$ENV_FILE" && -f "$ENV_FILE" ]]; then
    if grep -Eq "^[[:space:]]*(export[[:space:]]+)?${key}=[^[:space:]]+" "$ENV_FILE"; then
      echo "SET_IN_FILE"
      return
    fi
  fi
  echo "MISSING"
}

if [[ -n "$ENV_FILE" && ! -f "$ENV_FILE" ]]; then
  warn "Specified --env-file does not exist: ${ENV_FILE}"
fi

for key in SLACK_CLIENT_ID SLACK_CLIENT_SECRET SLACK_SIGNING_SECRET; do
  STATUS="$(env_var_status "$key")"
  case "$STATUS" in
    SET_IN_ENV)
      pass "${key} is set in current environment"
      ;;
    SET_IN_FILE)
      pass "${key} is present in ${ENV_FILE} (value redacted)"
      ;;
    MISSING)
      warn "${key} is not set locally (must be set in production secret manager)"
      ;;
  esac
done
echo

echo "=== Operator launch steps (January 31, 2027) ==="
STEPS=(
  "Step 1: Confirm pre-launch code gates (mount slackChannelBindingRoutes in orgs.ts, schedule inbound_event retention pruning, publish docs)."
  "Step 2: Set SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, and SLACK_SIGNING_SECRET in production secrets and run: gh variable set API_WARM_INSTANCE --body \"true\""
  "Step 3: Deploy docket-api BEFORE saving the Slack manifest so url_verification passes at https://${API_HOST}/internal/ingest/slack."
  "Step 4: Import infra/slack/docket-app-manifest.yaml at https://api.slack.com/apps replacing <api-host> with ${API_HOST} and <web-host> with ${WEB_HOST}."
  "Step 5: Upload icon (apps/web/public/icons/icon-512.png or 1024x1024 export), set Privacy URL https://${WEB_HOST}/privacy, Terms URL https://${WEB_HOST}/terms, Support email support@clearthedocket.com, and copy listing text from docs/marketing/slack-app-directory-listing.md."
  "Step 6: Activate Public Distribution under Manage Distribution and upload 6 real 1600x1000 PNG screenshots."
  "Step 7: Run live smoke tests (p99 ACK < 1.5s, capture, contextual broadcast, unfurl privacy isolation, App Home defer_reason_required, /docket ephemeral replies, Focus sync, Paid Canvas, tokens_revoked, Android com.Slack dedup)."
  "Step 8: Add reviewer Docket account + walkthrough and click Submit for Review (allow 5-10 business days before January 31, 2027)."
)

for step in "${STEPS[@]}"; do
  printf '%s\n' "$step"
  pause_if_interactive
done
echo

echo "Summary: ${PASS_COUNT} passed, ${WARN_COUNT} warnings, ${FAIL_COUNT} failed"
if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
