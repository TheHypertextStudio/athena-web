# Slack App Directory and Entitlement Specification

> **Status:** Active. Scope cut to the features that work on 2027-01-01.
> **Readers:** API engineers, security reviewers, and Slack App Directory submission owners.
> **Action required:** Configure dev and prod Slack apps from [`docket-app-manifest.yaml`](../../../infra/slack/docket-app-manifest.yaml), enforce the entitlement gates in [`slack-entitlements.ts`](../../../apps/api/src/lib/slack-entitlements.ts), and complete the open items below before the end-of-January-2027 Marketplace submission.

Docket ships one dual-grant Slack app covering workspace bot workflows (`xoxb-`) and opt-in personal user tiers (`xoxp-`). This specification owns the App Directory scope justification matrix, what the app offers, and privacy and data-handling disclosures. Product behavior and UX placement rules live in [`2026-12-28-slack-integration-design-brief.md`](../../design/proposals/2026-12-28-slack-integration-design-brief.md).

## Manifest and consent tiers

[`infra/slack/docket-app-manifest.yaml`](../../../infra/slack/docket-app-manifest.yaml) replaces the retired user-only manifest. Deploy separate dev and prod Slack apps from the same file because Slack allows only one Events API `request_url` per app.

Substitute two hostnames before importing the manifest:

- `<api-host>`: public API origin receiving webhooks, OAuth callbacks, interactivity payloads, and `/docket` slash commands.
- `<web-host>`: public Docket web origin registered under `features.unfurl_domains` for permission-safe link unfurling.

Two consent tiers share one app installation:

- **Workspace bot (`xoxb-`):** Installed once by an org admin in Org Settings → Connections.
- **Personal Presence tier (`xoxp-`):** Authorized per user in Personal Settings → Connections for Focus, timebox, OOO, and Place status sync plus DND snooze.

Neither tier may read message history. `token_rotation_enabled` stays `false` so `xoxp-` user tokens do not require refresh machinery. Immediate revocation relies on the `tokens_revoked` and `app_uninstalled` event subscriptions.

## Scope justification matrix

Every scope in the manifest maps to one shipped workflow. Reviewers reject unused scopes.

### Bot scopes (`xoxb-`, workspace install)

| Scope             | Concrete workflow                                                              |
| ----------------- | ------------------------------------------------------------------------------ |
| `commands`        | Registers `/docket` subcommands and the `Create in Docket` message shortcut.   |
| `chat:write`      | Posts and updates task cards, private link previews, and direct messages.      |
| `reactions:write` | Adds the completion reaction to a captured message when its task reaches Done. |
| `links:read`      | Receives `link_shared` events for Docket URLs matching `<web-host>`.           |
| `links:write`     | Publishes permission-safe channel or ephemeral unfurls through `chat.unfurl`.  |

### User scopes (`xoxp-`, optional per-user consent)

| Scope                 | Concrete workflow                                                            |
| --------------------- | ---------------------------------------------------------------------------- |
| `users.profile:write` | Writes Focus, timebox, OOO, and saved Place status with `status_expiration`. |
| `dnd:write`           | Enables and clears DND snooze during active Focus blocks.                    |

## Not offered, and what each would need

The server code for these exists but nothing reaches it. Bringing one back means adding its scope or event to the manifest and `SLACK_BOT_SCOPES`, adding its control in the web app, and testing it in a live workspace.

| Feature                                | Why it is out                                                                | Needs                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Emoji capture                          | Slack sends no trigger id with a reaction, so the capture form cannot open.  | A capture path without a modal, `reactions:read`, `reaction_added`.          |
| Athena assistant, drafts, huddles      | Nothing answers a message typed to the assistant.                            | A working reply path, `assistant:write`, assistant and `app_mention` events. |
| Thread reading, replies, bound threads | No screen turns on a bound thread, and reading replies needs history scopes. | History scopes and `message.*` events.                                       |
| Workflow Builder steps                 | The manifest declared no functions.                                          | Function declarations and `function_executed`.                               |
| Channel Canvas                         | Paid, and paid plans cannot be bought while billing is off.                  | Billing, `canvases:read`, `canvases:write`.                                  |
| Personal mention and DM capture        | The permission was requested but nothing used what it delivered.             | A consumer, history scopes, `user_events`.                                   |

## Endpoints, events, and interactivity

| Surface            | Path or identifier                                                 | Operational requirement                                       |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| Events API webhook | `POST https://<api-host>/internal/ingest/slack`                    | Verify `v0=` HMAC, persist to `inbound_event`, ACK in < 3 s.  |
| OAuth callback     | `GET https://<api-host>/internal/integrations/slack/callback`      | Verify signed `state`, seal token, store by reference.        |
| Interactivity      | `POST https://<api-host>/internal/integrations/slack/interactions` | Verify `v0=` HMAC and signed control token before mutating.   |
| Slash command      | `POST https://<api-host>/internal/integrations/slack/commands`     | Reply ephemerally in shared channels for personal commands.   |
| Message shortcut   | `callback_id: docket_quick_capture`                                | Opens the Quick Capture modal pre-filled from the message.    |
| Unfurl domain      | `<web-host>`                                                       | Checks workspace linkage and record visibility before unfurl. |

Subscribed bot events are `app_home_opened`, `link_shared`, `tokens_revoked`, and `app_uninstalled`. There are no user events. Run production API instances with `min-instances=1` so cold starts do not push webhook ACK latency past Slack's 3-second deadline (Slack disables delivery above a 5% failure rate over 60 minutes).

The webhook only verifies and stores a delivery. The inbound-event drain then hands it to `routeSlackInboundEvent`. `app_home_opened` and `link_shared` are processed right after Slack is acknowledged, because a person is waiting on them; the rest wait for the scheduled drain, every five minutes.

## Plans

Every feature the app offers is on Docket Free. [`slack-entitlements.ts`](../../../apps/api/src/lib/slack-entitlements.ts) still gates the dormant paid features, so one that returns keeps its gate.

## Privacy and data-handling disclosures

- **Encryption at rest.** All `xoxp-` and future `xoxb-` tokens pass through `sealCredential` (`apps/api/src/lib/credentials.ts`), which seals plaintext with AES-256-GCM (`v1:gcm:<iv>:<tag>:<data>`) using `CREDENTIALS_ENCRYPTION_KEY`. Tokens live in the Better Auth `account` table (`providerId='slack'`), and `integration.connection.credentialsRef` stores only the reference `account:slack:<slackUserId>`.
- **No background history scraping.** The app holds no history scope. It receives a message's text when a person captures it, and the links in a message that contains a Docket URL.
- **Revocation and uninstall.** `tokens_revoked` and `app_uninstalled` handlers flip affected grants to `error` immediately so no outbound post or unfurl retries with dead credentials. Users receive an application-owned reconnect notice in Settings.
- **Zero-content logging.** Structured API logs record request IDs, event IDs, team IDs, integration IDs, and stable error codes. Never log raw Slack message bodies, thread snippets, OAuth tokens, signing secrets, or user emails.
- **Personal-workspace and privacy guards.** Anchor Card broadcast cascade Rule 1 blocks channel broadcasts for personal workspaces, private records, and foreign orgs. Link unfurling falls back to ephemeral user-scoped previews for private or cross-workspace links. Focus sync defaults to generic (`Focusing`) for personal-workspace work unless the user opts in.
- **Untrusted content provenance.** Pass every fetched Slack text payload through `wrapUntrustedSlackContent` (`apps/api/src/lib/slack-untrusted.ts`) before model exposure or cross-surface context injection. It strips ASCII control characters, zero-width/bidi spoofing characters, and active Slack broadcast tokens (`<!here>`, `<!channel>`, `<!everyone>`, `<!subteam^...>`) before delegating to `markProvenance(..., 'external_agent', ...)` in `apps/api/src/agent/provenance.ts`. Use `sanitizeSlackMrkdwn` before rendering untrusted Slack text inside Block Kit `mrkdwn` fields. A saved message's task description is read by people, so it uses `quoteSlackMessage` instead: the same cleanup, shown as a quote with its channel, without the model envelope.

## Open items before Marketplace submission

The [launch runbook](../slack-launch-runbook.md#open-before-launch) keeps the list.
