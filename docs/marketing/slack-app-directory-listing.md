# Slack App Directory Listing Copy

> **Status:** Ready for Slack App Directory submission (target: January 31, 2027)
> **Source of truth:** [`infra/slack/docket-app-manifest.yaml`](../../infra/slack/docket-app-manifest.yaml), [`docs/engineering/specs/slack-app-directory.md`](../engineering/specs/slack-app-directory.md), [`apps/docs/guides/manage/slack.mdx`](../../apps/docs/guides/manage/slack.mdx)
> **Copy gate:** Checked against [`docs/design/copy-rubric.md`](../design/copy-rubric.md) (no hype words, no unshipped Phase 4 Athena promises, exact Free/Paid split).

Copy each field below directly into the Slack App Dashboard (`https://api.slack.com/apps` → **Manage Distribution** / **App Directory**).

## Listing metadata

| Field              | Limit          | Exact copy                                                                                                              |
| ------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| App name           | 35 chars       | `Docket`                                                                                                                |
| Short description  | 100 chars      | `Capture Slack messages as Docket tasks, keep Anchor Cards updated, and sync Focus status.`                             |
| Primary category   | Marketplace    | `Project Management`                                                                                                    |
| Secondary category | Marketplace    | `Productivity`                                                                                                          |
| Developer name     | Required       | `Hypertext Studio, LLC`                                                                                                 |
| Support email      | Required       | `support@clearthedocket.com`                                                                                            |
| Privacy policy URL | Required       | `https://clearthedocket.com/privacy`                                                                                    |
| Terms URL          | Optional       | `https://clearthedocket.com/terms`                                                                                      |
| Documentation URL  | Optional       | `https://clearthedocket.com/docs/guides/manage/slack`                                                                   |
| Pricing URL        | Required       | `https://clearthedocket.com/pricing`                                                                                    |
| App icon           | 512–2000px PNG | `apps/web/public/icons/icon-512.png` (512×512 PNG; export 1024×1024 from `packages/brand` if Slack requests higher DPI) |
| Background color   | Hex            | `#1a1a2e`                                                                                                               |

## Long description (4,000 character max)

```text
Docket connects Slack conversations to structured work without turning channels into a second task tracker. Use Slack for discussion, capture, and quick status checks while tasks, schedules, dependencies, reviews, and history stay in Docket.

Free tier (included for every Docket workspace)
- Quick Capture: Turn any Slack message into a Docket task using the Create in Docket message shortcut or your chosen capture emoji (defaults to :pushpin:; org admins and members can pick any standard or custom Slack emoji). The message stays attached as a slack_thread reference instead of overwriting your task title.
- Live Anchor Cards: Each captured task posts one compact Anchor Card that updates in place when task fields change (coalesced over 15 to 30 seconds). A six-rule deterministic broadcast policy keeps personal, private, stale, or high-burst captures inside the originating thread.
- Permission-safe Link Unfurling: Docket URLs for Tasks, Projects, Cycles, Initiatives, Programs, Milestones, Deliverables, and Views preview inline with Assign to me, Change status, Add to Today, Start timer, and Open in Docket actions. Private, personal-workspace, and cross-organization links return ephemeral user-only previews so titles never leak into shared channels.
- App Home: View Today and active Focus timer controls, answer or defer Needs you items (decisions, expiring questions, deliverable reviews, blocked agents, and teammate context requests), inspect Working sessions, and mark Since stories caught up across Web, Android, and MCP.
- Focus and Work Schedule sync: Opt in to push active Focus timers, pinned timeboxes, dated days off, and saved Places to your Slack status with explicit expiration timestamps and optional Do Not Disturb snooze. Org admins set a privacy ceiling (Generic, Project, or Task), and personal-workspace tasks default to Generic (Focusing) unless you opt in.
- Slash commands: Run /docket capture, /docket now, /docket focus, /docket pause, /docket done, /docket link, and /docket help. Personal commands reply ephemerally inside shared channels.

Paid tier (Docket Pro at $8/month per organization, or Docket for Teams from $29/month for up to 10 people)
- Channel bindings and living read-only Canvases: Bind a Slack channel to one public Project, Initiative, Program, or Team to pre-fill Quick Capture defaults and maintain one pinned read-only Canvas updated when health, Cycle, milestones, deliverables, or blockers change.
- Opt-in bidirectional bound threads: Mirror status transitions, deliverables, milestone changes, and selected comments for high-stakes tasks without flooding ordinary threads.
- Automations and Workflow Builder steps: Use Slack triggers (reaction_added, bound_thread_reply, mention, huddle_ended), outbound actions (slack.postMessage, slack.react, slack.replyThread), and three custom Workflow Builder steps: Create work item, Start process, and Request decision in Needs you.

Access and privacy
Docket uses separate consent tiers inside one Slack app: a workspace bot install (xoxb-) that sees zero personal direct messages, an optional personal Presence tier (xoxp-) for Focus and Work Schedule status sync, and an optional personal Capture tier (xoxp-) for opt-in mention and DM capture. Tokens are encrypted at rest with AES-256-GCM. Docket does not run background history sweeps over conversations.history or conversations.replies.

Athena AI assistant features in Slack (conversational split-pane, thread synthesis, huddle synthesis, and approval-gated Slack Connect replies) are not part of this release and are planned for a later phase.

Built by Hypertext Studio, LLC (https://hypertext.studio). Support: support@clearthedocket.com.
```

## Pricing summary (Marketplace selector)

Select **Freemium** (or **Free plan available / Paid upgrades required**):

- **Docket Free:** Quick Capture, `slack_thread` attachments, Live Anchor Cards, permission-safe Link Unfurling, App Home, Focus and Work Schedule presence sync, and `/docket` slash commands.
- **Docket Pro (\$8/month per organization) and Docket for Teams (from \$29/month for up to 10 people):** Unlocks living read-only Channel Canvases, Slack Workflow Builder steps, and opt-in bidirectional bound threads. Both plans grant the `shared_work` entitlement.
- No per-seat Slack add-on fee is charged beyond the Docket workspace plan.

## Scope justification block for Slack reviewers

Paste the tables below into the Slack Marketplace reviewer submission form.

### Bot scopes (`xoxb-`, workspace install)

| Scope             | Reviewer justification                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `commands`        | Registers `/docket` slash commands and the `Create in Docket` message shortcut (`docket_quick_capture`).                |
| `chat:write`      | Posts and updates Live Anchor Cards in place (`chat.update`), posts opt-in bound thread updates, and sends DM handoffs. |
| `reactions:read`  | Receives `reaction_added` events so users can capture messages with their configured standard or custom capture emoji.  |
| `reactions:write` | Adds a `:white_check_mark:` reaction (`slack.react`) when a linked Docket task reaches Done.                            |
| `links:read`      | Receives `link_shared` events for URLs on `clearthedocket.com`.                                                         |
| `links:write`     | Publishes permission-safe channel or user-scoped ephemeral previews through `chat.unfurl`.                              |
| `canvases:read`   | Reads bound channel Canvas metadata before refreshing the pinned read-only Canvas in place.                             |
| `canvases:write`  | Creates and updates one pinned read-only Canvas per channel bound to a Docket Project, Initiative, Program, or Team.    |
| `channels:read`   | Resolves public channel names and lists bindable channels inside Org Settings.                                          |
| `groups:read`     | Resolves private channel names where a workspace member has invited the Docket bot.                                     |
| `users:read`      | Resolves Slack display names so unlinked message authors keep accurate `source-person` attribution in Docket.           |
| `im:write`        | Opens direct message channels for App Home notifications and teammate `context_request` handoff cards.                  |

### User scopes (`xoxp-`, optional per-user consent)

These scopes are not requested during workspace bot installation. Individual users grant them separately from **Personal Settings → Connections → Slack**.

| Tier     | Scope                 | Reviewer justification                                                                                                                |
| -------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Presence | `users.profile:write` | Writes Focus timer, pinned timebox, dated day-off, and saved Place statuses with an explicit `status_expiration` timestamp.           |
| Presence | `dnd:write`           | Enables Do Not Disturb snooze for the duration of an active Focus block and clears it on pause or completion.                         |
| Capture  | `channels:history`    | Receives push `message.channels` events in public channels the opting-in user belongs to. No background history sweeps are performed. |
| Capture  | `groups:history`      | Receives push `message.groups` events in private channels the opting-in user belongs to. No background history sweeps are performed.  |
| Capture  | `im:history`          | Receives push `message.im` events for the opting-in user's direct messages.                                                           |
| Capture  | `mpim:history`        | Receives push `message.mpim` events for the opting-in user's group direct messages.                                                   |
| Capture  | `authorizations:read` | Calls `apps.event.authorizations.list` before routing any DM event in multi-user workspaces so messages never cross between accounts. |

### Data handling and token rotation note

- `token_rotation_enabled` is `false` so long-lived `xoxp-` grants stay valid without refresh races; immediate revocation is handled by the `tokens_revoked` and `app_uninstalled` event subscriptions, which mark affected integrations as `error` inside the same database transaction as the `inbound_event` write.
- All tokens are sealed with AES-256-GCM before storage in the Better Auth `account` table (`providerId='slack'`).
- Request signatures (`v0=` HMAC-SHA256) are verified over raw request bodies with a 300-second replay window before writing to `inbound_event` and returning HTTP `200`.

## Test-reviewer walkthrough

Provide a dedicated reviewer Docket organization (on **Docket for Teams** so both Free and Paid paths are testable) plus a test Slack workspace invite. Do **not** paste live credentials into this file; generate and send reviewer credentials through the Slack submission portal only.

1. **Install workspace bot:** Open **Org Settings → Connections → Slack** in the reviewer Docket org, click **Connect Slack**, and approve the bot install in the test Slack workspace. Confirm status shows `connected` and no personal DM scopes are requested.
2. **Capture a message:** Post a fresh top-level message in a test channel. Invoke **More actions → Create in Docket** (or react with `:pushpin:`). Verify the Quick Capture modal pre-fills the title and shows a reason line under **Also post card to `#<channel>`**. Submit and confirm one Live Anchor Card posts with the task key and **Open in Docket** button.
3. **Verify in-place Anchor Card update:** Open the created task in Docket, change its status or assignee, wait 30 seconds, and confirm Slack updates the existing Anchor Card in place without posting a new message.
4. **Verify unfurl privacy isolation:** Paste (a) a public task URL from the linked org and (b) a private or personal-workspace task URL into a shared channel. Confirm (a) unfurls publicly with inline controls and (b) returns only an ephemeral user-scoped preview invisible to a second Slack user.
5. **Verify App Home and `defer_reason_required`:** Open **Docket → Home** in Slack. Confirm Today, Needs you, Working, and Since render. Defer a Needs you item three times and confirm the third click opens the private deferral reason modal instead of hiding the item.
6. **Verify `/docket` slash commands:** Run `/docket help`, `/docket focus 15`, `/docket now`, `/docket pause`, and `/docket done` inside a public channel. Confirm every response is ephemeral.
7. **Verify Focus presence sync:** Authorize the optional Personal Presence tier in **Personal Settings → Connections → Slack**. Start a Focus session in Docket and confirm Slack status updates with an expiration timestamp and clears when paused.
8. **Verify Paid channel binding and Canvas:** Bind the test channel to a public Project in Org Settings, confirm the pinned read-only Canvas is created/updated, and mark the task Done to verify the `:white_check_mark:` reaction and Anchor Card update.
9. **Verify revocation:** Uninstall the Docket app from the test Slack workspace. Confirm Org Settings switches to the disconnected banner (`Slack disconnected. Anchor Cards and link previews are paused until an org admin reconnects.`).

## Screenshot shot list (1600×1000 or 2000×1250 PNG, real UI captures only)

Capture these six real rendered screenshots from a seeded test Slack workspace and Docket organization before submitting (no mockups or approximated chrome):

| #   | Shot                           | What it must show                                                                                                                                                                   | Aspect / size |
| --- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Quick Capture modal            | Open `Create in Docket` modal over a channel message with pre-filled title, vocabulary labels, checked **Also post card** box with reason line, and `slack_thread` context preview. | 1600×1000 PNG |
| 2   | Live Anchor Card               | Compact Anchor Card inside a thread showing task key, title, state dot, assignee, due date, **Open in Docket**, and overflow menu.                                                  | 1600×1000 PNG |
| 3   | Permission-safe unfurling      | Side-by-side channel view showing a public org task unfurl with inline buttons alongside the ephemeral private preview (`Only you can see this preview`).                           | 1600×1000 PNG |
| 4   | App Home Hub mirror            | Slack Home tab displaying Today & Focus strip, Needs you queue (multiple item kinds), Working strip, and Since stories with **Mark caught up**.                                     | 1600×1000 PNG |
| 5   | Focus status and Settings      | Docket Immersive Focus status badge (`Focusing · <project> until ... · DND on`) paired with Slack profile status and Org Settings privacy ceiling.                                  | 1600×1000 PNG |
| 6   | Living read-only Canvas (Paid) | Bound Slack channel with pinned Docket Canvas showing health, active Cycle, milestones, open deliverables, and links back to Docket.                                                | 1600×1000 PNG |
