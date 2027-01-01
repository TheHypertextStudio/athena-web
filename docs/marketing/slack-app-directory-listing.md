# Slack App Directory Listing Copy

> **Status:** Draft. Do not submit until the open items in the [launch runbook](../engineering/slack-launch-runbook.md#open-before-launch) are closed.
> **Source of truth:** [`infra/slack/docket-app-manifest.yaml`](../../infra/slack/docket-app-manifest.yaml), [`docs/engineering/specs/slack-app-directory.md`](../engineering/specs/slack-app-directory.md), [`apps/docs/guides/manage/slack.mdx`](../../apps/docs/guides/manage/slack.mdx)
> **Rule:** Describe only what the manifest's scopes and events support.

Copy each field below directly into the Slack App Dashboard (`https://api.slack.com/apps` → **Manage Distribution** / **App Directory**).

## Listing metadata

| Field              | Limit          | Exact copy                                                                                                              |
| ------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| App name           | 35 chars       | `Docket`                                                                                                                |
| Short description  | 100 chars      | `Capture Slack messages as Docket tasks, keep task cards updated, and sync Focus status.`                               |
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
Docket connects Slack conversations to your tasks. Use Slack for discussion; keep tasks, schedules, dependencies, and reviews in Docket.

- Capture: Turn any Slack message into a Docket task with the Create in Docket message shortcut. The message stays attached to the task as a link back to the thread.
- Task cards: A captured task gets one card in the thread that updates in place when the task changes. Invite @Docket to a channel to get cards there.
- Link previews: Docket links preview inline with actions such as Assign to me and Add to Today. Links to private or personal work show a preview only to you.
- App Home: See Today and your Focus timer, answer or defer items that need you, and catch up on what changed.
- Slash commands: /docket capture, now, focus, pause, done, link, and help. Personal commands reply only to you.
- Focus status: If you turn it on, Docket sets your Slack status and Do Not Disturb during Focus time, days off, and saved places. Admins cap how much detail a status can show.

Docket does not read your message history. It receives a message's text when you capture it or when it contains a Docket link.

Built by Hypertext Studio, LLC (https://hypertext.studio). Support: support@clearthedocket.com.
```

## Pricing summary (Marketplace selector)

Select the free option. Every feature above is included on Docket Free. The app has no add-on fee.

## Scope justification block for Slack reviewers

Paste the tables below into the Slack Marketplace reviewer submission form.

### Bot scopes (`xoxb-`, workspace install)

| Scope             | Reviewer justification                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `commands`        | Registers the `/docket` slash command and the `Create in Docket` message shortcut.                       |
| `chat:write`      | Posts and updates task cards, sends private link previews, and sends direct messages the user asked for. |
| `reactions:write` | Adds a `:white_check_mark:` reaction to a captured message when its task is done.                        |
| `links:read`      | Receives `link_shared` events for URLs on `clearthedocket.com`.                                          |
| `links:write`     | Publishes permission-safe channel previews, or previews only the viewer can see, through `chat.unfurl`.  |

### User scopes (`xoxp-`, optional per-user consent)

These are not requested during workspace installation. Each person grants them from **Personal Settings → Connections → Slack**.

| Scope                 | Reviewer justification                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `users.profile:write` | Writes Focus timer, timebox, day-off, and saved place statuses with an explicit `status_expiration`. |
| `dnd:write`           | Turns on Do Not Disturb for the length of a Focus block and clears it on pause or completion.        |

### Data handling and token rotation note

- `token_rotation_enabled` is `false` so long-lived `xoxp-` grants stay valid without refresh races; immediate revocation is handled by the `tokens_revoked` and `app_uninstalled` event subscriptions, which mark affected integrations as `error` inside the same database transaction as the `inbound_event` write.
- All tokens are sealed with AES-256-GCM before storage in the Better Auth `account` table (`providerId='slack'`).
- Request signatures (`v0=` HMAC-SHA256) are verified over raw request bodies with a 300-second replay window before writing to `inbound_event` and returning HTTP `200`.

## Test-reviewer walkthrough

Provide a dedicated reviewer Docket organization plus a test Slack workspace invite. Do **not** paste live credentials into this file; generate and send reviewer credentials through the Slack submission portal only.

1. **Install workspace bot:** Open **Org Settings → Connections → Slack** in the reviewer Docket org, click **Connect Slack**, and approve the bot install in the test Slack workspace. Confirm status shows `Connected`.
2. **Capture a message:** Invite `@Docket` to a test channel and post a message. Choose **More actions → Create in Docket**. Verify the Quick Capture modal pre-fills the title and shows a reason line under **Also post card to `#<channel>`**. Submit and confirm one Live Anchor Card posts with the task key and **Open in Docket** button.
3. **Verify in-place Anchor Card update:** Open the created task in Docket, change its status or assignee, wait 30 seconds, and confirm Slack updates the existing Anchor Card in place without posting a new message.
4. **Verify unfurl privacy isolation:** Paste (a) a public task URL from the linked org and (b) a private or personal-workspace task URL into a shared channel. Confirm (a) unfurls publicly with inline controls and (b) returns only an ephemeral user-scoped preview invisible to a second Slack user.
5. **Verify App Home and `defer_reason_required`:** Open **Docket → Home** in Slack. Confirm Today, Needs you, Working, and Since render. Defer a Needs you item three times and confirm the third click opens the private deferral reason modal instead of hiding the item.
6. **Verify `/docket` slash commands:** Run `/docket help`, `/docket focus 15`, `/docket now`, `/docket pause`, and `/docket done` inside a public channel. Confirm every response is ephemeral.
7. **Verify Focus status:** Link your account in **Personal Settings → Connections → Slack**. Start a Focus session in Docket and confirm Slack status updates with an expiration timestamp and clears when paused.
8. **Verify channel binding:** Bind the test channel to a public Project in Org Settings, capture a message there, confirm the project is pre-filled, and mark the task done to see the `:white_check_mark:` reaction and card update.
9. **Verify revocation:** Uninstall the Docket app from the test Slack workspace. Confirm Org Settings switches to the disconnected banner (`Slack disconnected. Anchor Cards and link previews are paused until an org admin reconnects.`).

## Screenshot shot list (1600×1000 or 2000×1250 PNG, real UI captures only)

Capture these five real rendered screenshots from a seeded test Slack workspace and Docket organization before submitting (no mockups or approximated chrome):

| #   | Shot                      | What it must show                                                                                                                                                                   | Aspect / size |
| --- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Quick Capture modal       | Open `Create in Docket` modal over a channel message with pre-filled title, vocabulary labels, checked **Also post card** box with reason line, and `slack_thread` context preview. | 1600×1000 PNG |
| 2   | Live Anchor Card          | Compact Anchor Card inside a thread showing task key, title, state dot, assignee, due date, **Open in Docket**, and overflow menu.                                                  | 1600×1000 PNG |
| 3   | Permission-safe unfurling | Side-by-side channel view showing a public org task unfurl with inline buttons alongside the ephemeral private preview (`Only you can see this preview`).                           | 1600×1000 PNG |
| 4   | App Home Hub mirror       | Slack Home tab displaying Today & Focus strip, Needs you queue (multiple item kinds), Working strip, and Since stories with **Mark caught up**.                                     | 1600×1000 PNG |
| 5   | Focus status and Settings | Docket Immersive Focus status badge (`Focusing · <project> until ... · DND on`) paired with Slack profile status and Org Settings privacy ceiling.                                  | 1600×1000 PNG |
