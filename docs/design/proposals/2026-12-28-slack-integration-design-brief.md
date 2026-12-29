# Slack integration design brief

> **Status:** Proposal (2026-12-28)
> **Readers:** Product designers, web engineers, and API engineers working on Docket's connections and collaboration surfaces.
> **Action required:** Use this brief to produce Block Kit prototypes, web UI wireframes, and the implementation specification for Phases 1 through 3. Keep Athena assistant features out of scope until Phase 4.

## Recommendation

Build a single dual-grant Slack app that pulls work into Docket, keeps live representations updated in Slack, and refuses to turn Slack into a second task tracker. Ship deterministic two-way workflows first: capture into `slack_thread` attachments, in-place Live Anchor Cards, permission-safe link unfurling, a Hub Attention App Home, Focus and Work Schedule presence sync, and channel-level bindings with living Canvases. Defer Athena's conversational AI Assistant split-pane, thread-to-suggestion synthesis, huddle synthesis, and Slack Connect draft approvals to Phase 4 while keeping the manifest, adapter, and UI slots ready for them.

## 1. Repository baseline and platform limits

Two partial Slack implementations sit in this repository today, and they pull in opposite directions.

- The retired observer design in [`slack-integration.md`](../../engineering/specs/slack-integration.md), [`observer-slack.ts`](../../../packages/integrations/src/observer-slack.ts), and [`slack-relevance.ts`](../../../apps/api/src/consumers/slack-relevance.ts) uses only `xoxp-` user tokens with no bot user. It can observe personal mentions and DMs, but it cannot open modals, publish App Home views, unfurl links, post Anchor Cards, or manage channel Canvases.
- The dormant agent adapter in [`agent-surface-slack.ts`](../../../packages/integrations/src/agent-surface-slack.ts) uses only a workspace `xoxb-` bot token and fails closed in [`external-agent-publisher.ts`](../../../apps/api/src/lib/external-agent-publisher.ts). It has no presence scopes, no personal DM visibility, and no work-graph capture UI.

Unifying both designs inside one Slack app removes that split. The design must also obey five hard platform constraints from day one:

1. **Three-second ACK deadline.** Slack disables event delivery when failures exceed 5% over 60 minutes. Every webhook and interaction endpoint must verify the `v0=` HMAC signature, persist to `inbound_event`, and return HTTP `200` before calling downstream APIs. Production API instances must keep `min-instances=1` to avoid cold-start timeouts.
2. **History API rate limits for non-Marketplace apps.** Slack throttles `conversations.history` and `conversations.replies` sharply for apps outside the Slack App Directory. Ingestion must rely on push events from the Events API and targeted on-demand thread fetches when a person captures a message or opens a thread drawer. Background polling sweeps are prohibited.
3. **DM fan-out safety in multi-user workspaces.** As [`slack-relevance.ts`](../../../apps/api/src/consumers/slack-relevance.ts) notes, the event payload's `authorizations` array can be incomplete. Any personal user-token DM ingestion must call `apps.event.authorizations.list` with `authorizations:read` before routing a DM so one person's message never appears in another person's Stream.
4. **Revocation and uninstall handling.** Subscribe to `tokens_revoked` and `app_uninstalled` so revoked grants flip immediately to `error` and surface an application-owned reconnect state in Docket Settings.
5. **Android notification duplication.** Docket Android already captures `com.Slack` notifications into `POST /v1/me/inbound` as specified in [`device-notification-sync.md`](../../engineering/specs/device-notification-sync.md). Running Android notification triage and Slack Events ingestion on the same workspace creates duplicate observations unless the server suppresses `com.Slack` triage references when a live Slack grant covers that workspace.

## 2. Strategic principle: asymmetric authority favoring Docket

Slack is where interruptions, decisions, and quick questions happen. Docket is where structured work, dependencies, schedules, reviews, and historical truth live. High bandwidth means moving facts across both tools with minimal friction while keeping write authority inside Docket.

The table below sets the exact division of work across both tools.

| Capability             | Happens in Slack                                                                                   | Stays in Docket                                                                      | Handoff rule                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Capture                | Message Shortcut, capture emoji, Quick Capture modal, `/docket capture`                            | Triage queue management, bulk cleanup, template editing                              | Anchor Card links straight to the created Task                |
| Status and ownership   | Live Anchor Card updates, inline `Assign to me` and `Change status` on unfurls                     | Full workflow state configuration, custom fields, cross-project re-org               | Mutations commit in Docket and project back via `chat.update` |
| Daily execution        | Today strip, active timer display, `/docket now`, `/docket focus`, `/docket pause`, `/docket done` | Daily and weekly planning, timebox dragging, dependency resolution, `reorganizeDay`  | App Home links straight to `/plan/day` or Immersive Focus     |
| Decisions and review   | `Needs you` App Home rows, modal replies for `question` and `blocked` claims, `Defer` with reason  | Full deliverable reading, long-form document authoring, side-by-side diffs           | Review rows open the exact Task Resources tab                 |
| Project alignment      | Channel-pinned read-only Canvas, concise milestone and risk posts                                  | Initiative and Program planning, Cycle setup, Health update authoring                | Canvas header opens the bound Docket object                   |
| Context and discussion | Thread replies, linked-URL references, optional bound-thread updates                               | Canonical Task Activity rail, `slack_thread` attachments, `source-person` resolution | Messages remain attached evidence rather than tasks           |

Four product mechanics make Docket the center of gravity rather than an invisible backend:

1. **In-place Live Anchor Cards.** Updating one Anchor Card via `chat.update` turns Slack into a window onto Docket's live record instead of a noisy stream of stale notifications.
2. **Evidence over conflation.** Following [`email-to-task.md`](../../engineering/specs/email-to-task.md), a Slack thread is an attachment on a Task rather than the Task itself. People write an imperative Task title while the message stays linked as context.
3. **Docket owns presence.** Focus timers, pinned timeboxes, dated days off, and saved Places push outward to Slack status and DND. Slack never writes back into Docket's Work Schedule.
4. **Org vocabulary everywhere.** Every Slack modal, Anchor Card, unfurl, and Canvas resolves entity names through `Organization.vocabulary` so an org using `Campaign` or `Client request` sees those terms inside Slack rather than hardcoded internal names.

This brief rejects four common alternatives:

- **Peer-to-peer Slack Lists sync.** Syncing two independent task databases guarantees conflict states and teaches teams to treat Slack Lists as authoritative.
- **Full planners or task boards inside Slack modals.** Complex scheduling and dependency editing become cramped inside Slack's modal width limits and pull users away from Docket's keyboard-first surface.
- **Auto-creating tasks from every channel message.** Ambient creation floods Triage with low-signal chatter and breaks trust in the task list.
- **Separate Slack apps for bot and user features.** Two installs double admin review work and break identity continuity when Phase 4 enables Athena.

The subsystem component diagram in [`2026-12-28-slack-authority-boundaries.mmd`](2026-12-28-slack-authority-boundaries.mmd) shows how Slack surfaces, the Docket ingress and relay boundary, and Docket's authoritative subsystems connect. Mutations commit in Docket first and project back to Slack through the rate-limited relay.

## 3. Access and consent model

Run one shared Slack app with two separate consent tiers. Separating workspace scopes from personal scopes avoids admin blockers and prevents personal DM visibility from leaking into shared org installs.

| Tier                             | Token type | Granted by                                         | Purpose                                                                                                                  | Initial scopes                                                                                                                                                                          |
| -------------------------------- | ---------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace bot install            | `xoxb-`    | Org admin in Org Settings → Connections            | App Home, Quick Capture, Anchor Cards, unfurling, bound threads, Canvases, Workflow Builder, slash commands, automations | `commands`, `chat:write`, `reactions:read`, `reactions:write`, `links:read`, `links:write`, `canvases:read`, `canvases:write`, `channels:read`, `groups:read`, `users:read`, `im:write` |
| Personal Presence tier           | `xoxp-`    | Individual user in Personal Settings → Connections | Immersive Focus status, timebox status, DND snooze, Work Schedule OOO and Place sync                                     | `users.profile:write`, `dnd:write`                                                                                                                                                      |
| Personal Capture tier (optional) | `xoxp-`    | Individual user in Personal Settings → Connections | Opt-in personal mention and DM capture into `event_recipient` and `thread_participation`                                 | `channels:history`, `groups:history`, `im:history`, `mpim:history`, `authorizations:read`                                                                                               |

Both personal tiers store sealed tokens in the Better Auth `account` table (`providerId='slack'`), reusing the credential sealing pattern from `sealCredential`. Once an org admin installs the workspace bot, any member can link their personal Slack account without another admin approval ceremony. A workspace-only install sees zero personal DMs.

## 4. Slack-side UI/UX design

Six Slack surfaces cover capture, live visibility, Hub decisions, team alignment, and workday presence. Every interactive control validates a signed Docket control token and rechecks the acting user's current Docket workspace permissions before mutating data.

### 4.1 Capture and Live Anchor Cards

A person can turn any Slack message into Docket work through a Message Shortcut (`Create in Docket`) or a capture reaction. Workspaces and individual users choose any standard or custom Slack emoji for reaction capture rather than locking to one forced default. Both triggers run the sequence in [`2026-12-28-slack-capture-and-sync-flow.mmd`](2026-12-28-slack-capture-and-sync-flow.mmd).

The Quick Capture modal contains these ordered fields:

1. **Title:** Use an editable single-line input pre-filled with a cleaned first line of the message and a prompt encouraging an action phrase.
2. **Destination:** Show workspace, team, and optional project or parent pickers pre-filled from the channel's binding when one exists. Render every label through `Organization.vocabulary`.
3. **Owner and timing:** Provide an assignee picker (defaulting to the capturing user or left unassigned), priority, and an optional target date.
4. **Add to Today:** Include an unchecked-by-default toggle that adds the created Task to today's unaccepted or accepted daily plan.
5. **Also post card to `#<channel>`:** Show a checkbox pre-selected by the contextual broadcast rules below with one short reason line underneath (for example, `Checked: fresh request in bound channel`, `Unchecked: personal workspace`, `Unchecked: captured inside a thread`, or `Unchecked: burst cooldown active`). Disable the checkbox when a hard privacy block applies. Otherwise let the user flip it before submitting.
6. **Attached context preview:** Show a compact read-only summary with channel name, message author, timestamp, and permalink for the `slack_thread` attachment created alongside the Task.

On submission, Docket commits the Task, creates the `slack_thread` attachment, records unlinked Slack authors as `source-person` references, and posts one compact Live Anchor Card in the originating thread (optionally broadcast into the channel with `reply_broadcast: true`). The Anchor Card carries the Task key, title, workflow state dot, assignee, target date, and an `Open in Docket` button plus a compact overflow menu (`Assign to me`, `Change status`, `Add to Today`, `Start timer`). Rapid edits inside Docket coalesce over a 15-to-30-second debounce window before updating the Anchor Card via `chat.update` without adding new messages. When the Task completes, the Automations engine adds a `:white_check_mark:` reaction to the source message (`slack.react`) and updates the Anchor Card to Done with an optional one-line completion receipt. Teams can also configure a lifecycle automation rule (`slack.replyThread` with `reply_broadcast: true`) to broadcast one concise completion receipt when a bound-channel task closes with an attached deliverable.

Docket decides the initial `Also post card to #<channel>` state with a deterministic six-step cascade evaluated from top to bottom with zero model calls:

| Order | Rule                             | Condition                                                                                                                                                                           | Placement                                                                              |
| ----- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1     | Privacy block                    | Destination is a personal workspace, a private-visibility record, or an org that does not match the channel's linked org                                                            | Ephemeral confirmation or private thread reply (never broadcast; checkbox disabled)    |
| 2     | Channel admin override           | Bound channel sets `Always thread` or `Always broadcast`                                                                                                                            | Follow channel setting (still subject to Rule 1)                                       |
| 3     | Thread depth and staleness guard | Source message is inside an existing thread, is older than 2 hours, or already has 5 or more newer channel messages below it                                                        | Thread reply so Docket never drops an out-of-context card at the bottom of the channel |
| 4     | Burst cooldown                   | Docket already broadcast 2 or more Anchor Cards in the same channel during the last 10 minutes                                                                                      | Thread reply so post-meeting triage never floods the room                              |
| 5     | Contextual broadcast             | Fresh top-level shared org message where the channel is bound to the destination object, the Task is assigned to someone other than the capturer, or priority is `high` or `urgent` | Channel broadcast (`reply_broadcast: true`)                                            |
| 6     | Default fallback                 | Self-assigned `medium`, `low`, or `none` priority capture in an unbound channel                                                                                                     | Thread reply                                                                           |

### 4.2 Opt-in bidirectional bound threads

Bound threads are disabled by default on ordinary tasks so Docket does not turn Slack channels into ticket logs. Teams enable binding per task or per channel rule for high-stakes items such as incidents, launches, and client requests.

- **Docket to Slack:** Status transitions, attached deliverables, milestone changes, and comments where the author selects `Share to Slack` post concise updates to the bound thread. Ordinary internal comments stay private to Docket.
- **Slack to Docket:** Replies only sync as Task comments when a person uses the capture reaction, invokes the message shortcut, or opts the thread into `Mirror all replies`. Unlinked Slack participants keep their real Slack identity via `source-person` attribution from [`people.md`](../../engineering/specs/people.md) without sending invitations.

### 4.3 Permission-safe link unfurling

Register `links:read` and `links:write` for Docket URLs covering Tasks, Projects, Cycles, Initiatives, Programs, Milestones, Deliverables, and Views. Before publishing a channel-visible unfurl, the server checks that the target record belongs to a workspace linked to that channel and satisfies channel visibility rules.

- **Public unfurl:** Shows record type and vocabulary label, identifier, title, workflow state or health badge, owner, target date, and parent context. Inline buttons offer `Assign to me`, `Change status`, `Add to Today`, `Start timer`, and `Open in Docket`.
- **Private or cross-workspace fallback:** Uses Slack's user-scoped ephemeral unfurl (`chat.unfurl` with `user_auth_required` or ephemeral delivery) so private titles, personal workspace tasks, and foreign org records never leak into a shared channel.

### 4.4 Slack App Home as Hub Attention mirror

App Home renders no parallel state. It reads the exact canonical server endpoints documented in [`hub-attention.md`](../../engineering/specs/hub-attention.md) and [`daily-planning.md`](../../core/daily-planning.md): `GET /v1/hub/needs-you`, `GET /v1/hub/working`, `GET /v1/hub/since`, and the caller's accepted day plan.

App Home orders four sections vertically:

1. **Today and Focus strip.** Shows the active timer (with `Pause` and `Done`), remaining planned blocks, and direct links to `/plan/day` and Immersive Focus. A day without an accepted plan displays Docket's reminder with one `Open Daily Planner` link instead of reproducing the planner inside Slack.
2. **Needs you queue.** Mirrors all five item kinds in server urgency order: `decision`, expiring `question`, deliverable `review`, `blocked` external agent, and teammate `context_request`. Approving or rejecting runs the signed transition. Answering a `question` or `blocked` item opens a modal whose submission writes straight back to the task claim so an external agent waiting on `next_work` resumes. Accepting or returning a `review` item completes the Task or records feedback. Clicking `Defer` calls `POST /v1/hub/needs-you/deferrals`; when the server returns `409 defer_reason_required` on the third deferral, Slack opens a private reason modal rather than hiding the item quietly. Clicking `Ask teammate for context` opens a Slack user picker and posts a `context_request` card to that teammate's DM without granting decision authority.
3. **Working strip.** Lists active sessions, live external `next_work` claims, and the `latticeQueued` count, with a signed `Stop` action where supported.
4. **Since stories.** Shows the top ranked consequence stories and a `Mark caught up` button that calls `PUT /v1/hub/since`, advancing `hub.since_seen_through` across Web, Android, and MCP together.

### 4.5 Channel bindings, living Canvases, and Workflow Builder

Org admins bind a Slack channel to one Docket Project, Initiative, Program, or Team. Each binding powers three deterministic capabilities:

- **Capture defaults.** Quick Capture modals opened in a bound channel pre-select that workspace, team, and parent object.
- **Living read-only Canvas.** Docket maintains one pinned Canvas per bound channel and updates it whenever health, active Cycle, milestones, open deliverables, or blockers change. People read current status in the channel tab without interrupting teammates, and every row links back to Docket.
- **Automations and Workflow Builder.** Extend [`automations.md`](../../engineering/specs/automations.md) with `source: 'slack'` event projections (`reaction_added`, `bound_thread_reply`, `mention`, `huddle_ended`) keyed in `inbound_task_route` by `teamId:channelId:threadTs` so repeated events update the routed Task rather than duplicating it. Add outbound actions `slack.postMessage`, `slack.react`, and `slack.replyThread` alongside `task.route` and `process.start`. Expose three native Slack Workflow Builder steps backed by existing Docket services: `Create work item`, `Start process`, and `Request decision in Needs you`.

### 4.6 Presence, Work Schedule, and slash commands

Personal presence sync maps Docket's existing time and schedule state directly to Slack without letting Slack edit Docket:

- **Focus and timebox sync.** Starting an Immersive Focus session or entering a pinned block sets Slack status with an explicit `status_expiration` timestamp and optionally enables `dnd.setSnooze` for the block's duration. Users choose among three privacy levels: generic (`Focusing`), project name (`Focusing · Q1 Launch`), or exact task title. Org admins set an org-level privacy ceiling (`Generic only`, `Up to project name`, or `Allow task titles`). For work in that org, Focus sync defaults to the highest detail level the org ceiling permits. Tasks from a personal workspace default to generic (`Focusing`) unless the user opts in to showing personal titles in a work Slack.
- **Work Schedule and Places sync.** Dated days off and active saved Places from [`work-schedule.md`](../../core/work-schedule.md) set matching OOO or working-location Slack statuses (for example, `Working from Studio` or `Mobile`). Manual Slack status edits never alter Docket's canonical schedule.
- **Slash command grammar.** Register `/docket` with six fast subcommands: `/docket capture [title]`, `/docket now`, `/docket focus [minutes]`, `/docket pause`, `/docket done`, and `/docket link`. Personal commands invoked inside public channels reply ephemerally so private schedules stay private.

## 5. Docket-side UI/UX design

All web UI follows [`craft-rubric.md`](../craft-rubric.md): calm IBM Plex Sans and Plex Mono typography, Material Design 3 neutral surfaces with at least 90% neutral tone, earned semantic color, and progressive disclosure.

### 5.1 The `slack_thread` attachment and live thread drawer

Add `slack_thread` to `attachment_kind` alongside `email` and `url`. Store workspace ID, channel ID, channel name, thread timestamp, canonical permalink, author metadata, reply count, and a snapshot snippet. Inside a Task or Project's Resources/Attachments section, render a quiet monochrome row displaying the channel name, author, timestamp, reply count, and snippet. Clicking the row opens a right-side thread drawer that fetches live replies on demand using the caller's authorized Slack grant. The drawer includes an `Open in Slack` link, a permission-gated `Reply in Slack` composer (hidden when the user lacks posting authority or on Slack Connect channels in Phases 1–3), and a non-destructive `Unlink thread` action.

### 5.2 Task Activity rail linked discussions

Close the gap documented in [`task-activity-sessions.md`](../../engineering/specs/task-activity-sessions.md) by projecting linked Slack discussions into the chronological Task Activity rail. When a Slack message pastes a Docket Task URL or binds a thread to a Task, insert a compact row containing source identity, channel name, speaker (or `source-person`), timestamp, permalink, and a collapsible excerpt. Label each row explicitly as related discussion rather than proof of status change or completion. Enforce workspace and channel visibility checks before pagination so restricted messages never leave gaps or reveal titles.

### 5.3 Settings ownership boundaries

Preserve the existing three-owner personal settings separation (`Work schedule`, `Places`, `Connected accounts`).

- **Org Settings → Connections → Slack** owns the workspace bot install, channel-to-work-object bindings, per-channel Anchor Card broadcast mode (`Contextual (default)`, `Always broadcast`, `Always thread`), default capture emoji (any standard or custom emoji), Focus status privacy ceiling, public unfurl visibility rules, Canvas refresh toggle, and workspace Slack automation rules.
- **Personal Settings → Connections → Slack** owns the user's `xoxp-` link, Focus/timebox status toggle, DND snooze toggle, status privacy level (bounded by the org ceiling), personal-workspace title disclosure toggle, Work Schedule/Place sync toggle, personal capture emoji override, and the opt-in Personal Capture/Stream tier.
- **Personal Settings → Notifications** registers the user's Slack DM as a `contact_point` inside [`notification-service.md`](../../engineering/specs/notification-service.md), obeying quiet hours, Focus suppression, and durable `notification_delivery` tracking.

### 5.4 People, Focus, Inbox, and Android coexistence

- **People and `source-person`.** Unmapped Slack authors render consistently with their Slack display name and provenance badge. Managers can link or consolidate them inline through [`people.md`](../../engineering/specs/people.md) without interrupting capture.
- **Immersive Focus indicator.** While Focus sync is active, show a compact status indicator (for example, `Slack · Focusing until 15:30 · DND on`) with a one-click `Pause sync` control.
- **Inbox and Triage provenance.** Captured items carry a compact Slack channel badge pointing back to the attached thread.
- **Android coexistence.** When a user has a live Slack grant covering a workspace, suppress `com.Slack` notification triage entries from that workspace in [`device-notification-sync.md`](../../engineering/specs/device-notification-sync.md) so the same message is never triaged twice.

## 6. Copy standards and anti-noise guardrails

All Slack and web copy must pass [`copy-rubric.md`](../copy-rubric.md). Name the exact record, state, consequence, and action, and drop hype words or narrated chrome.

The table below gives concrete copy for five core states.

| Surface                 | Example copy                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Anchor Card             | `DKT-142 · Finalize booth shipping manifest` · `In progress · Assigned to Priya · Due Jan 8` · `[Open in Docket]`    |
| Private unfurl fallback | `This link points to a private Docket task. Only you can see this preview.` · `[Open in Docket]`                     |
| Quick Capture subtitle  | `Saves to Events · Q1 Conference with this Slack thread attached.`                                                   |
| Focus status            | `Focusing · Q1 Conference (until 15:30)`                                                                             |
| Revoked grant notice    | `Slack disconnected. Anchor Cards and link previews are paused until an org admin reconnects.` · `[Reconnect Slack]` |

Enforce five anti-noise rules across every surface:

1. **Edit in place.** Update Anchor Cards and Canvases in place rather than posting sequential status messages.
2. **Debounce edits.** Coalesce field updates over 15 to 30 seconds before calling `chat.update`.
3. **Zero echo loops.** Ignore events carrying `bot_id`, `subtype: 'bot_message'`, or Docket's own bot user ID.
4. **Respect quiet hours and Focus.** Suppress non-urgent Slack DM notifications during Docket quiet hours and active Focus blocks.
5. **Ephemeral personal answers.** Send `/docket now`, private deferral prompts, and private unfurls as ephemeral messages when triggered inside shared channels.

## 7. Future Athena seams (deferred to Phase 4)

Athena features stay out of Phases 1 through 3 so the team ships a fast, deterministic source-of-truth integration first. Reserve four narrow seams now so Phase 4 lands without reinstalling the app, splitting databases, or redrawing screens:

1. **Single Slack app manifest.** Keep room in the same app manifest to add `assistant:write`, `assistant_thread_started`, `assistant_thread_context_changed`, and streaming message APIs (`chat.startStream`, `chat.appendStream`, `chat.stopStream`) later without splitting bot and user installs.
2. **Dormant adapter preserved.** Leave [`agent-surface-slack.ts`](../../../packages/integrations/src/agent-surface-slack.ts) registered inside `agentSurfaceAdapters` behind its current fail-closed publisher in [`external-agent-publisher.ts`](../../../apps/api/src/lib/external-agent-publisher.ts). Phase 4 will reuse the same `xoxb-` install, Better Auth identity link, signed control tokens, and `inbound_event` WAL defined in [`athena-agent.md`](../../engineering/specs/athena-agent.md).
3. **Explicit UI slots.** Reserve a secondary `Draft with Athena` slot next to `Create` in the Quick Capture modal (creating pending Suggestions rather than auto-tasks), an `Ask Athena for context` button beside teammate context delegation in App Home `Needs you`, and a top-slot card in the Today strip for Directive Posture checks from [`curfew-integration.md`](../../engineering/specs/curfew-integration.md). In Phase 4, thread synthesis can also pass a team-commitment or personal-note hint into the `Also post card to #<channel>` pre-selection while keeping the privacy block (Rule 1) and burst cooldown (Rule 4) as server-enforced hard guards.
4. **Untrusted content and external-send safety.** Treat every fetched Slack payload as untrusted text behind provenance wrappers now. When Phase 4 adds Huddle note synthesis and Slack Connect channels, apply the exact approval-gated outbound boundary from [`athena-inbound-mail.md`](../../engineering/athena-inbound-mail.md) so external replies always require human approval of the exact message snapshot inside Docket.

## 8. Phased rollout and acceptance metrics

Ship four vertical waves so every phase delivers standalone value and tests real user gravity toward Docket.

| Wave                                  | Scope                                                                                                                                                                                                                                                                 | Exit criteria                                                                                                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1: Source-of-Truth Core         | Dual-grant OAuth, `tokens_revoked`/`app_uninstalled`, Quick Capture modal, reaction capture, `slack_thread` attachment, Live Anchor Cards, permission-safe Link Unfurling, Task Activity linked discussions                                                           | Zero private-link leaks across cross-workspace unfurl tests; webhook p99 ACK below 1.5 seconds; debounced `chat.update` verified under rapid edits                                        |
| Phase 2: Daily Gravity and Hub        | App Home (`Today`, `Needs you`, `Working`, `Since`), `defer_reason_required` modal, teammate context delegation, Focus and Work Schedule/Place presence sync, slash commands, Slack DM `contact_point`                                                                | Every `Needs you` action matches Web/Android counts exactly; `Mark caught up` advances `hub.since_seen_through` across all clients; Focus status expires cleanly on pause or completion   |
| Phase 3: Team and Org Velocity        | Channel-to-work-object bindings, living read-only Canvases, opt-in bound threads, `source: 'slack'` automation projections, `task.route`, `process.start`, `slack.postMessage`, `slack.react`, `slack.replyThread`, Workflow Builder steps, Android `com.Slack` dedup | Repeated thread events converge onto one `inbound_task_route` row; zero duplicate triage rows when Android and Slack both observe one workspace; Canvas updates remain strictly read-only |
| Phase 4: Athena Activation (deferred) | AI Assistant split-pane, dynamic suggested prompts, streaming responses, Block Kit `proposalGroupId` editing, thread-to-suggestion synthesis, Huddle follow-ups, Directive Posture DMs, approval-gated Slack Connect                                                  | Passes untrusted-content injection tests and human-approval gating regardless of autonomy dial                                                                                            |

Target Slack Marketplace (App Directory) release for the end of January 2027. Prepare App Directory review artifacts and final scope lists during Phases 1 and 2 so higher Marketplace `conversations.history` rate tiers are active at launch.

### Plan gating

Free and Paid tiers split along individual source-of-truth workflows versus team-wide automation and assistant features:

| Tier | Included capabilities                                                                                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Free | Quick Capture (Message Shortcut and chosen capture emoji), `slack_thread` attachments, Live Anchor Cards, permission-safe Link Unfurling, App Home (`Today`, `Needs you`, `Working`, `Since`), Focus and Work Schedule presence sync, and slash commands |
| Paid | Living read-only Channel Canvases, Slack Workflow Builder custom steps, opt-in bidirectional bound threads, and Phase 4 Athena assistant capabilities                                                                                                    |

### Success metrics

Measure success with five concrete behavioral metrics rather than raw install counts:

- **Capture-to-open ratio:** Share of Tasks created from Slack that are opened in Docket within 48 hours.
- **Anchor Card reuse:** Number of in-place `chat.update` transitions per Anchor Card versus total Slack messages posted (target below 0.2 follow-up messages per transition).
- **Hub settlement speed:** Median time from `Needs you` creation to settlement from Slack App Home versus Web.
- **Unfurl safety rate:** Zero confirmed cross-tenant or private-title disclosures in production and automated security tests.
- **Focus sync adoption:** Share of active Immersive Focus users who enable presence/DND sync and keep it enabled after 14 days.

## 9. Settled decisions

All five product decisions are settled as of 2026-12-28. The brief is ready for the Phase 1 engineering specification.

1. **Capture emoji.** Workspaces and users pick any standard or custom Slack emoji for reaction capture.
2. **Focus presence privacy default.** Focus sync supports all three levels (`Focusing`, project name, exact task title), defaults to the highest level the org privacy ceiling permits for org work, and defaults to generic (`Focusing`) for personal-workspace work unless the user opts in.
3. **Slack Marketplace launch target.** Target App Directory release at the end of January 2027 so Marketplace rate tiers are live at launch.
4. **Plan gating.** Free includes Capture, `slack_thread` attachments, Live Anchor Cards, Link Unfurling, App Home, presence sync, and slash commands. Paid includes living Canvases, Workflow Builder steps, opt-in bound threads, and Phase 4 Athena features.
5. **Contextual Anchor Card placement.** Evaluate the six-step deterministic cascade in Section 4.1 (privacy block, channel admin override, thread-depth and staleness guard, burst cooldown, contextual broadcast triggers, and thread-reply fallback) to pre-select the `Also post card to #<channel>` modal checkbox with one plain-language reason line. Org admins can override each bound channel to `Contextual (default)`, `Always broadcast`, or `Always thread`.
