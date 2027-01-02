# Docket Sunrise plugin for Curfew

This standalone plugin connects Docket's `docket://hub/directive` (`directive/1`) feed to Curfew's open `sunrise-gate/1` daily-plan plugin contract. It lives completely outside Curfew's codebase and imports no internal modules from either Curfew or Docket.

## Requirements

- Node.js 20 or newer (uses built-in `fetch`; zero npm dependencies).
- A Docket OAuth access token with read access to `docket://hub/directive` (and optionally write access for `acknowledge_directive`).

## Install

Copy this folder into Curfew's plugins directory so the folder name matches `id` in `plugin.json`:

```sh
mkdir -p "$HOME/Library/Application Support/Curfew/Plugins/docket-sunrise"
cp plugin.json gate.mjs "$HOME/Library/Application Support/Curfew/Plugins/docket-sunrise/"
```

Then enable **Hold until today's plan is ready** in Curfew → Settings → Sunrise.

## Configuration

Supply credentials through environment variables visible to Curfew when it invokes the plugin:

- `DOCKET_ACCESS_TOKEN`: Bearer token sent to Docket's MCP endpoint.
- `DOCKET_TOKEN_FILE`: Path to a file containing the Bearer token (used if `DOCKET_ACCESS_TOKEN` is unset).
- `DOCKET_MCP_URL`: Optional MCP endpoint override (defaults to `https://mcp.clearthedocket.com/mcp`).
- `DOCKET_WEB_URL`: Optional link target for the plugin's `actionURL` button (defaults to `https://app.clearthedocket.com`).

## Behavior

- When `CURFEW_SUNRISE_ACTION` is `check` (the default), the plugin initializes an MCP session, reads `docket://hub/directive`, maps the `day_start` gate to `sunrise-gate/1` (`open` or `holding`), and prints the validated JSON payload to stdout.
- When `CURFEW_SUNRISE_ACTION` is `acknowledge`, the plugin reads a `sunrise-gate-ack/1` payload from stdin and sends a best-effort `acknowledge_directive` tool call. Errors are logged to stderr without blocking Sunrise completion.

## Test

```sh
node --test plugins/curfew-sunrise/gate.test.mjs
```
