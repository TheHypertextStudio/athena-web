# Slack App Directory and Entitlement Specification

> **Status:** Active target specification (2026-12-28)
> **Readers:** API engineers, security reviewers, and Slack App Directory submission owners.
> **Action required:** Configure dev and prod Slack apps from [`docket-app-manifest.yaml`](../../../infra/slack/docket-app-manifest.yaml), enforce the entitlement gates in [`slack-entitlements.ts`](../../../apps/api/src/lib/slack-entitlements.ts), and complete the open items below before the end-of-January-2027 Marketplace submission.

Docket ships one dual-grant Slack app covering workspace bot workflows (`xoxb-`) and opt-in personal user tiers (`xoxp-`). This specification owns the App Directory scope justification matrix, the Free/Paid/Phase-4 entitlement contract, privacy and data-handling disclosures, and the reserved Athena seams. Product behavior and UX placement rules live in [`2026-12-28-slack-integration-design-brief.md`](../../design/proposals/2026-12-28-slack-integration-design-brief.md).

## Manifest and consent tiers

[`infra/slack/docket-app-manifest.yaml`](../../../infra/slack/docket-app-manifest.yaml) replaces the retired user-only manifest. Deploy separate dev and prod Slack apps from the same file because Slack allows only one Events API `request_url` per app.

Substitute two hostnames before importing the manifest:

- `<api-host>`: public API origin receiving webhooks, OAuth callbacks, interactivity payloads, and `/docket` slash commands.
- `<web-host>`: public Docket web origin registered under `features.unfurl_domains` for permission-safe link unfurling.

Three consent tiers share one app installation without forcing personal DM access on workspace admins:

- **Workspace bot (`xoxb-`):** Installed once by an org admin in Org Settings → Connections. Sees zero personal DMs.
- **Personal Presence tier (`xoxp-`):** Authorized per user in Personal Settings → Connections for Focus, timebox, OOO, and Place status sync plus DND snooze.
- **Personal Capture tier (`xoxp-`):** Optional per-user opt-in adding personal mention, DM, and thread capture.

`token_rotation_enabled` stays `false` so `xoxp-` user tokens do not require refresh machinery. Immediate revocation relies on the `tokens_revoked` and `app_uninstalled` event subscriptions.

## Scope justification matrix

Every scope in the manifest maps to one concrete workflow. Scopes that have no Phase 1–3 user workflow are absent.

### Bot scopes (`xoxb-`, workspace install)

| Scope             | Concrete workflow                                                                  |
| ----------------- | ---------------------------------------------------------------------------------- |
| `commands`        | Registers `/docket` subcommands and the `Create in Docket` message shortcut.       |
| `chat:write`      | Posts and updates Live Anchor Cards, bound thread updates, and DM notifications.   |
| `reactions:read`  | Detects the workspace or user capture emoji via `reaction_added`.                  |
| `reactions:write` | Adds the completion reaction (`slack.react`) when a linked task reaches Done.      |
| `links:read`      | Receives `link_shared` events for Docket URLs matching `<web-host>`.               |
| `links:write`     | Publishes permission-safe channel or ephemeral unfurls through `chat.unfurl`.      |
| `canvases:read`   | Reads bound channel Canvas metadata before updating in place.                      |
| `canvases:write`  | Creates and refreshes read-only living Canvases pinned to bound channels.          |
| `channels:read`   | Resolves public channel names and lists bindable channels for Org Settings.        |
| `groups:read`     | Resolves private channel names where the bot has been invited.                     |
| `users:read`      | Resolves Slack display names for unlinked `source-person` attribution.             |
| `im:write`        | Opens DM channels for App Home notifications and `context_request` handoff cards.  |
| `assistant:write` | Powers Phase 4 Athena split-pane threads, suggested prompts, and streamed replies. |

### User scopes (`xoxp-`, optional per-user consent)

| Tier     | Scope                 | Concrete workflow                                                                   |
| -------- | --------------------- | ----------------------------------------------------------------------------------- |
| Presence | `users.profile:write` | Writes Focus, timebox, OOO, and saved Place status with `status_expiration`.        |
| Presence | `dnd:write`           | Enables and clears DND snooze during active Focus blocks.                           |
| Capture  | `channels:history`    | Delivers `message.channels` user events in public channels the user belongs to.     |
| Capture  | `groups:history`      | Delivers `message.groups` user events in private channels the user belongs to.      |
| Capture  | `im:history`          | Delivers `message.im` user events for the user's direct messages.                   |
| Capture  | `mpim:history`        | Delivers `message.mpim` user events for the user's group direct messages.           |
| Capture  | `authorizations:read` | Calls `apps.event.authorizations.list` before routing DMs in multi-user workspaces. |

`users:read` moved from the retired user-scope list to the bot-scope list so one workspace grant covers display-name resolution for all members.

## Endpoints, events, and interactivity

| Surface            | Path or identifier                                                 | Operational requirement                                       |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| Events API webhook | `POST https://<api-host>/internal/ingest/slack`                    | Verify `v0=` HMAC, persist to `inbound_event`, ACK in < 3 s.  |
| OAuth callback     | `GET https://<api-host>/internal/integrations/slack/callback`      | Verify signed `state`, seal token, store by reference.        |
| Interactivity      | `POST https://<api-host>/internal/integrations/slack/interactions` | Verify `v0=` HMAC and signed control token before mutating.   |
| Slash command      | `POST https://<api-host>/internal/integrations/slack/commands`     | Reply ephemerally in shared channels for personal commands.   |
| Message shortcut   | `callback_id: docket_quick_capture`                                | Opens the Quick Capture modal pre-filled from the message.    |
| Unfurl domain      | `<web-host>`                                                       | Checks workspace linkage and record visibility before unfurl. |

Subscribed bot events are `app_home_opened`, `app_mention`, `assistant_thread_started`, `assistant_thread_context_changed`, `function_executed`, `link_shared`, `reaction_added`, `tokens_revoked`, `app_uninstalled`, `message.channels`, and `message.groups`. Subscribed user events are `message.channels`, `message.groups`, `message.im`, and `message.mpim`. Run production API instances with `min-instances=1` so cold starts do not push webhook ACK latency past Slack's 3-second deadline (Slack disables delivery above a 5% failure rate over 60 minutes).

The webhook only verifies and stores a delivery. The inbound-event drain then hands it to `routeSlackInboundEvent`. `app_home_opened`, `link_shared` and `function_executed` are processed right after Slack is acknowledged, because a person is waiting on them; the rest wait for the scheduled drain, every five minutes.

## Free, Paid, and deferred entitlement contract

[`apps/api/src/lib/slack-entitlements.ts`](../../../apps/api/src/lib/slack-entitlements.ts) is the single server-side gate for Slack capabilities. Paid features reuse `assertProductCapability(organizationId, 'shared_work', database)` from [`product-capability.ts`](../../../apps/api/src/product-capability.ts), which grants access to active or in-grace `docket_pro` and `docket_teams` entitlements without introducing a parallel billing model.

| Tier | Features                                                                                                                    | Enforcement behavior                                                                                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Free | `quick_capture`, `slack_thread_attachment`, `anchor_cards`, `link_unfurling`, `app_home`, `presence_sync`, `slash_commands` | Always allowed; `assertSlackFeatureAllowed` skips billing lookups.                                                            |
| Paid | `channel_canvases`, `workflow_steps`, `bound_threads`, `athena_assistant`, `slack_connect_reply`, `huddle_synthesis`        | Requires active `shared_work` entitlement; throws `ProductRequiredError` (HTTP 402) or `BillingGraceExpiredError` (HTTP 402). |

Call `listSlackCapabilitiesForOrg` to drive Org Settings visibility and `assertSlackFeatureAllowed` inside every mutation or webhook dispatch handler.

## Privacy and data-handling disclosures

- **Encryption at rest.** All `xoxp-` and future `xoxb-` tokens pass through `sealCredential` (`apps/api/src/lib/credentials.ts`), which seals plaintext with AES-256-GCM (`v1:gcm:<iv>:<tag>:<data>`) using `CREDENTIALS_ENCRYPTION_KEY`. Tokens live in the Better Auth `account` table (`providerId='slack'`), and `integration.connection.credentialsRef` stores only the reference `account:slack:<slackUserId>`.
- **No background history scraping.** Ingestion relies on push Events API deliveries and targeted on-demand thread fetches when a person captures a message or opens the thread drawer. Background sweeps over `conversations.history` or `conversations.replies` are prohibited.
- **Revocation and uninstall.** `tokens_revoked` and `app_uninstalled` handlers flip affected grants to `error` immediately so no outbound post or unfurl retries with dead credentials. Users receive an application-owned reconnect notice in Settings.
- **Zero-content logging.** Structured API logs record request IDs, event IDs, team IDs, integration IDs, and stable error codes. Never log raw Slack message bodies, thread snippets, OAuth tokens, signing secrets, or user emails.
- **DM fan-out safety.** Event payloads can carry incomplete `authorizations` arrays in multi-user workspaces. Before routing any personal `im` or `mpim` event, verify recipient membership through `apps.event.authorizations.list` using `authorizations:read`.
- **Personal-workspace and privacy guards.** Anchor Card broadcast cascade Rule 1 blocks channel broadcasts for personal workspaces, private records, and foreign orgs. Link unfurling falls back to ephemeral user-scoped previews for private or cross-workspace links. Focus sync defaults to generic (`Focusing`) for personal-workspace work unless the user opts in.
- **Untrusted content provenance.** Pass every fetched Slack text payload through `wrapUntrustedSlackContent` (`apps/api/src/lib/slack-untrusted.ts`) before model exposure or cross-surface context injection. It strips ASCII control characters, zero-width/bidi spoofing characters, and active Slack broadcast tokens (`<!here>`, `<!channel>`, `<!everyone>`, `<!subteam^...>`) before delegating to `markProvenance(..., 'external_agent', ...)` in `apps/api/src/agent/provenance.ts`. Use `sanitizeSlackMrkdwn` before rendering untrusted Slack text inside Block Kit `mrkdwn` fields.

## Phase 4 Athena activation

Phase 4 capabilities are active inside the same unified Slack app install behind paid `shared_work` gating:

1. **Manifest and client APIs.** `features.assistant_view`, `assistant:write`, `app_mention`, `assistant_thread_started`, `assistant_thread_context_changed`, `function_executed`, agent session lifecycle methods (`agents.sessions.setStatus`, `agents.sessions.rename`), Custom Function completion methods (`functions.completeSuccess`, `functions.completeError`), suggested prompts (`assistant.threads.setSuggestedPrompts`), and streaming methods (`chat.startStream`, `chat.appendStream`, `chat.stopStream`, with `chat.postMessage` fallback) are enabled in [`docket-app-manifest.yaml`](../../../infra/slack/docket-app-manifest.yaml) and [`slack-client.ts`](../../../packages/integrations/src/slack-client.ts).
2. **Live external-agent publisher.** [`external-agent-publisher.ts`](../../../apps/api/src/lib/external-agent-publisher.ts) binds `slack` to `publishSlack` using [`slack-agent-credential.ts`](../../../apps/api/src/lib/slack-agent-credential.ts) and [`agent-surface-slack.ts`](../../../packages/integrations/src/agent-surface-slack.ts).
3. **Approval-gated outbound boundary.** Slack Connect replies and Huddle synthesis follow [`athena-inbound-mail.md`](../athena-inbound-mail.md): outbound Slack Connect sends require `approvedActivityId` backed by an immutable SHA-256 snapshot hash (`computeSlackOutboundSnapshotHash` / `verifySlackOutboundApprovalSnapshot` in `apps/api/src/lib/slack-untrusted.ts`) approved by a human actor in Docket. Untrusted Slack messages cannot approve actions regardless of autonomy settings.

## Open items before Marketplace submission

Two gaps remain in the repository and belong to follow-on submission work:

1. App Directory icon PNG assets (512×512 to 2000×2000) and privacy-policy/support URLs must be uploaded in the Slack App UI before submission.
2. An `inbound_event` retention pruning job is not yet scheduled; define the exact retention window (for example, 30 days for processed payloads) before Marketplace review.
