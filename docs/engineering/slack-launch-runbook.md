# Slack App Directory Launch Runbook (Target: January 31, 2027)

> **Reader:** The Docket release owner executing the production Slack app setup, smoke tests, and Slack App Directory submission.
> **Action:** Work through Steps 1 through 8 in order. Run `scripts/slack-app-directory-checklist.sh` first to verify in-repo assets and environment variable presence without printing secret values.

Slack only accepts a submission once the app is installed on **10 or more active workspaces**, where active means used in the past 28 days ([review guide](https://docs.slack.dev/slack-marketplace/slack-marketplace-review-guide/), checked January 1, 2027). Preliminary review then takes up to 10 business days and functional review up to 10 weeks. A listing by **January 31, 2027** is therefore out of reach; January 31 can only be the date to submit by, and only if 10 workspaces are using the app before then. Slack also requires a demo video that shows installation, OAuth, setup, use and uninstallation.

## Open before launch

Checked January 1, 2027. Do not submit until each is closed.

1. **Manifest and listing match what works.** The manifest subscribes to `app_mention`, `message.channels` and `message.groups` without the bot scopes they need (`app_mentions:read`, `channels:history`, `groups:history`), and to `function_executed` without declaring any functions. The Athena assistant pane opens but nothing answers a message typed into it. Emoji capture cannot open its form, because Slack sends no trigger id with a reaction. Paid features cannot be bought while `BILLING_ENABLED` is `false` in production.
2. **Privacy policy.** `https://clearthedocket.com/privacy` does not mention Slack. Proposed text, not yet approved, for the version of the app without channel message events:
   > **Slack.** When you connect Slack, Docket receives your workspace and member identifiers and display names. It receives message text and links when you capture a message or paste a Docket link. What you capture stays with your work until you delete it; we delete the raw events Slack sends us after 30 days. If you turn on status sync, Docket sets your Slack status and Do Not Disturb. Disconnecting stops further access.
3. **`inbound_event` retention.** Nothing deletes stored webhook deliveries. The text above promises 30 days, so the pruning job must ship before the text is published.
4. **Support address.** Confirm mail to `support@clearthedocket.com` reaches someone.

## Step 1: Run the local checklist helper

Run the read-only helper from the repository root:

```bash
./scripts/slack-app-directory-checklist.sh --non-interactive
```

Confirm the manifest check, icon check, and repo readiness checks report cleanly. Omit `--non-interactive` for an interactive step-by-step walkthrough during launch.

## Step 2: Set the production secrets

Production is the `docket-api-production` Cloudflare Worker and Container. Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET` as secrets on that Worker, never in the repository. The container reads secrets only when it starts, so restart it after setting them.

Deploy the API **before** importing the Slack manifest, because Slack sends a live `url_verification` challenge to `POST https://api.clearthedocket.com/internal/ingest/slack` as soon as Event Subscriptions are saved.

The container sleeps when idle and a cold start takes several seconds, longer than Slack's 3-second deadline. The scheduled jobs call the API every few minutes, which should keep it awake. Confirm that with the latency check in Step 6.

Verify the API responds before continuing:

```bash
curl -fsS -o /dev/null -w "%{http_code}\n" https://api.clearthedocket.com/v1/health
```

Expected output: `200`.

## Step 3: Create or update the Slack app from the manifest

Use separate Slack apps for staging/dev and production because Slack allows only one Events API `request_url` per app.

1. Open `https://api.slack.com/apps` and select **Create New App → From a manifest** (or open the existing production **Docket** app and go to **App Manifest**).
2. Select your Hypertext Studio Slack workspace.
3. Copy [`infra/slack/docket-app-manifest.yaml`](../../infra/slack/docket-app-manifest.yaml) and substitute:
   - `<api-host>` → `api.clearthedocket.com`
   - `<web-host>` → `clearthedocket.com`
4. Verify `token_rotation_enabled` stays `false` and Phase 4 Athena fields (`assistant:write`, `assistant_thread_started`, `assistant_thread_context_changed`, `features.assistant_view`) stay absent.
5. Save the manifest. Confirm Slack verifies:
   - Events URL: `https://api.clearthedocket.com/internal/ingest/slack` (shows **Verified**)
   - OAuth redirect URL: `https://api.clearthedocket.com/internal/integrations/slack/callback`
   - Interactivity URL: `https://api.clearthedocket.com/internal/integrations/slack/interactions`
   - Slash command `/docket` URL: `https://api.clearthedocket.com/internal/integrations/slack/commands`
   - Unfurl domain: `clearthedocket.com`
6. Copy **Client ID**, **Client Secret**, and **Signing Secret** from **Basic Information → App Credentials** into the production secrets from Step 2, then restart the API container.

## Step 4: Upload icons, legal URLs, and listing metadata

Slack's manifest schema does not accept icon or legal URL fields. Configure them manually in **Basic Information** and **Manage Distribution**:

1. **App Icon (512×512 to 2000×2000 PNG):** Upload `apps/web/public/icons/icon-512.png` (verified 512×512 RGBA PNG). If you want higher DPI for retina displays, export a 1024×1024 square PNG from `packages/brand` and upload that instead.
2. **Background color:** `#1a1a2e`.
3. **Display copy:** Copy App name, Short description (<= 100 chars), and Long description from [`docs/marketing/slack-app-directory-listing.md`](../marketing/slack-app-directory-listing.md).
4. **URLs:**
   - Privacy Policy URL: `https://clearthedocket.com/privacy`
   - Terms URL: `https://clearthedocket.com/terms`
   - Support email: `support@clearthedocket.com`
   - Documentation URL: `https://clearthedocket.com/docs/guides/manage/slack`
   - Pricing URL: `https://clearthedocket.com/pricing`
5. **Public Distribution:** In **Manage Distribution**, verify **Remove Hard Coded Information** is checked, confirm no hardcoded workspace tokens exist, and click **Activate Public Distribution**.

## Step 5: Capture real Marketplace screenshots

Capture the six 1600×1000 PNG screenshots listed in [`docs/marketing/slack-app-directory-listing.md`](../marketing/slack-app-directory-listing.md#screenshot-shot-list-16001000-or-20001250-png-real-ui-captures-only) from a seeded test Slack workspace and Docket organization. Upload them under **App Directory → Screenshots**.

## Step 6: Run live-workspace smoke tests

Run every check below against production `docket-api` and a dedicated test Slack workspace before submitting. Record pass/fail results in your release notes.

| #   | Check                                | Procedure                                                                                                                            | Pass criteria                                                                                                                                           |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Webhook ACK latency                  | Trigger 10 `reaction_added` or `link_shared` events and check the Worker's request latency for `POST /internal/ingest/slack`.        | p99 ACK latency is strictly `< 1.5s` (Slack's hard limit is 3.0s).                                                                                      |
| 2   | Quick Capture                        | Post a fresh top-level message in a test channel. Run **Create in Docket** and submit.                                               | Task is created with `slack_thread` attachment; Live Anchor Card posts in thread.                                                                       |
| 3   | Contextual broadcast                 | Capture (a) a fresh high-priority message in a bound shared channel and (b) a message in a personal workspace or older than 2 hours. | (a) defaults **Also post card** checked; (b) defaults unchecked (personal workspace locks the checkbox disabled).                                       |
| 4   | Anchor Card in-place update          | Edit task status and assignee rapidly twice inside Docket, wait 30 seconds.                                                          | Same Anchor Card updates via `chat.update`; zero duplicate status messages appear.                                                                      |
| 5   | Unfurl privacy isolation             | Paste one public org URL and one private/personal URL in a shared channel. Inspect as a second Slack user.                           | Public URL unfurls with inline actions; private URL returns ephemeral preview invisible to the second user.                                             |
| 6   | App Home + `defer_reason_required`   | Open **Docket → Home**, verify all four sections match Web counts, and defer one Needs you item three times.                         | Third deferral opens the private `defer_reason_required` modal instead of silently hiding the item.                                                     |
| 7   | `/docket` slash commands             | Run `/docket help`, `/docket focus 15`, `/docket now`, `/docket pause`, and `/docket done` in a public channel.                      | Every personal response is ephemeral.                                                                                                                   |
| 8   | Focus presence sync                  | Authorize Personal Presence tier, start Immersive Focus, inspect Slack status + DND, then pause.                                     | Status sets with `status_expiration`; pausing clears status and DND snooze. Personal-workspace task shows `Focusing` unless opted in.                   |
| 9   | Paid channel binding & Canvas        | On a Pro/Teams org, bind the test channel to a public Project and trigger a Canvas sync.                                             | Pinned read-only Canvas updates with health, Cycle, milestones, and Docket links.                                                                       |
| 10  | `tokens_revoked` / `app_uninstalled` | Revoke the bot token or uninstall the app from the test workspace.                                                                   | Integration flips to `error` immediately; Settings shows `Slack disconnected. Anchor Cards and link previews are paused until an org admin reconnects.` |
| 11  | Android coexistence                  | Observe a `com.Slack` notification on Android while connected to the same Slack workspace.                                           | Raw device notification stores; duplicate `notification_triage_event` is suppressed.                                                                    |

## Step 7: Submit to Slack App Directory

1. Open **App Directory → Review Submission Checklist** in the Slack App Dashboard.
2. Confirm every scope justification row matches [`docs/marketing/slack-app-directory-listing.md`](../marketing/slack-app-directory-listing.md#scope-justification-block-for-slack-reviewers).
3. Add the test-reviewer Docket account credentials (never stored in Git) and workspace invite URL, plus the step-by-step walkthrough from the listing doc.
4. Click **Submit for Review**.
5. Expect up to 10 business days of preliminary review and up to 10 weeks of functional review. Monitor `support@clearthedocket.com` and the Slack App Dashboard for reviewer questions. Do not add new scopes or change `request_url` while review is pending unless requested by Slack reviewers.

## Step 8: Post-approval checks

1. Confirm the listing is live in Slack Marketplace and test a fresh install from the Marketplace link into a clean workspace.
2. Verify `conversations.history` / `conversations.replies` rate tiers are elevated only for on-demand thread drawer reads (background sweeps remain disabled).
3. Monitor 5xx rate and p99 latency on `/internal/ingest/slack`, `/internal/integrations/slack/interactions`, and `/internal/integrations/slack/commands`.
4. Confirm zero raw Slack message content or tokens appear in structured API logs.

## Rollback

If an outage or security issue hits after approval:

1. Disable public distribution temporarily in **Slack App Dashboard → Manage Distribution** if new installs must pause.
2. Keep `POST /internal/ingest/slack` returning HTTP `200` for `tokens_revoked` and `app_uninstalled` so revocations still process cleanly.
3. For a suspected credential leak, rotate **Client Secret** and **Signing Secret** in Slack **Basic Information → App Credentials**, update the Worker secrets, and restart the container.
