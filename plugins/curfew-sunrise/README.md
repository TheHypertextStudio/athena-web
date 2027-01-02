# Docket Sunrise plugin for Curfew

This standalone plugin connects Docket's `docket://hub/directive` feed to Curfew's open `sunrise-gate/1` daily-plan plugin contract. It is written in strict erasable TypeScript that Node.js 24+ executes directly with zero build step and zero external npm dependencies.

## Quick start

Install the plugin into Curfew's plugins folder, sign in to Docket with OAuth PKCE, and verify the connection:

```sh
node plugins/curfew-sunrise/gate.ts install
node "$HOME/Library/Application Support/Curfew/Plugins/docket-sunrise/gate.ts" login
node "$HOME/Library/Application Support/Curfew/Plugins/docket-sunrise/gate.ts" status
```

Then turn on **Hold until today's plan is ready** in Curfew under **Settings → Sunrise**. Curfew lists **Docket** under **Plan source**.

## Commands

- `install [--dev-only | --prod-only | --target <dir>]`: Copies `gate.ts`, `oauth.ts`, `oauth-http.ts`, `install.ts`, and `cli.ts` into Curfew's `Plugins/docket-sunrise/` folder, removes any legacy `.mjs` files, and writes `plugin.json` with a stable path to `node`.
- `uninstall [--dev-only | --prod-only | --target <dir>]`: Removes the installed plugin folder.
- `login`: Discovers Docket's OAuth endpoints from `https://api.clearthedocket.com/mcp`, registers a loopback PKCE client, opens your browser for consent, and writes refreshable credentials to `~/.config/docket-sunrise/credentials.json` with mode `0600`.
- `logout`: Revokes the stored refresh token when supported and deletes local credentials and cached directive state.
- `status`: Shows installed locations, credential state, and a live gate check.
- `check`: Prints the translated `sunrise-gate/1` payload to stdout.

## Credentials and environment overrides

Because macOS GUI apps do not inherit shell environment variables from `.zshrc`, normal desktop use reads `~/.config/docket-sunrise/credentials.json` and refreshes access tokens automatically before expiry or after HTTP `401`. You can override defaults for testing or headless setups:

- `DOCKET_SUNRISE_CONFIG_DIR`: Overrides `~/.config/docket-sunrise`.
- `DOCKET_CREDENTIALS_FILE`: Overrides the credentials JSON path.
- `DOCKET_ACCESS_TOKEN`: Sends a static Bearer token instead of stored credentials.
- `DOCKET_TOKEN_FILE`: Reads a Bearer token or `docket-sunrise-credentials/1` JSON file.
- `DOCKET_MCP_URL`: Overrides `https://api.clearthedocket.com/mcp`.
- `DOCKET_WEB_URL`: Overrides `https://app.clearthedocket.com` for the gate button.

## Plugin mode

When invoked without subcommands, `gate.ts` implements Curfew's `sunrise-gate-plugin/1` contract:

- `CURFEW_SUNRISE_ACTION=check` (default): reads `docket://hub/directive`, caches the latest `directiveId` and `posture` locally, and prints a `sunrise-gate/1` JSON object (`open` or `holding`) to stdout.
- `CURFEW_SUNRISE_ACTION=acknowledge`: reads `sunrise-gate-ack/1` JSON from stdin and calls `acknowledge_directive`. If the directive was superseded, it rereads `docket://hub/directive` once and retries.

## Tests

```sh
node --test plugins/curfew-sunrise/gate.test.ts
```
