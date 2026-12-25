# Hub attention: one source per question

> **Area:** `hub` · **Routes:** `apps/api/src/routes/hub-attention.ts` · **Clients:** web Today,
> MCP `brief`, Android Home and widgets.

Every client that shows a person "what is going on" asks the same three questions. Each question
has exactly one server source. A client never rebuilds one of these from lower-level reads, because
two copies of the same concept drift apart.

| Question                  | Source                  | Built by                                     |
| ------------------------- | ----------------------- | -------------------------------------------- |
| What needs my decision?   | `GET /v1/hub/needs-you` | `routes/hub-needs-you.ts` `buildHubNeedsYou` |
| What is in flight?        | `GET /v1/hub/working`   | `routes/hub-working.ts`                      |
| What changed for me?      | `GET /v1/hub/since`     | `services/hub-since.ts` `buildHubSince`      |
| How far have I read that? | `PUT /v1/hub/since`     | `hub.since_seen_through`                     |

## Needs you

One queue of everything an agent is waiting on the caller for: proposed actions (`kind:
'decision'`), agent questions (`kind: 'question'`, an `agent_elicitation`), agent work to check
(`kind: 'review'`), questions from agents that had to stop (`kind: 'blocked'`) and other people's
requests for context (`kind: 'context_request'`). Time-sensitive
questions come first by expiry, then everything by when it was asked. Decisions are answered at the
existing proposal decision routes; questions at `POST /v1/me/elicitations/:id/answer`; stopped agents
at `POST /v1/hub/needs-you/answers`. Work to check is accepted at `POST /v1/hub/needs-you/acceptances`,
which completes the Task, or sent back with changes at `answers`.

A `blocked` item comes from `submit_work` with a `blockerReason`. The answer becomes a comment on the
Task and is stored on the claim, which returns the Task to the queue, and `next_work` hands both the
question and the answer to whichever agent takes it next (`services/work-queue-handback.ts`). Changes
asked for in a `review` travel the same way. An agent
that names a `blockerTaskId` instead asks nobody: the Task gets a dependency and returns when that
Task closes.

`/hub/today` `needsAttention.approvals` lists the Tasks behind this queue (`needsYouTaskIds`), so
Today and Needs you can never disagree. Items answered in writing (`blocked`, `context_request`) are
not approvals and are left out of it. A session with nothing proposed is not an approval.

Each decision, question and review also lists `resources`: the files and links attached to its Task or
sent with a comment on that Task, which is where an agent's deliverables go when it submits work. To
put something in front of the person deciding, attach it to the Task, through the Task's Resources tab
or the `attach_resource` tool. Attaching does not settle or hide the item. An item with no Task, and a
request for context, has none.

### Deferring, and asking for context first

Neither one decides anything. Both write a `needs_you_hold` row for one person and one item, and
the queue leaves that item out until it is due.

| Route                                | Effect                                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `POST /v1/hub/needs-you/deferrals`   | Hides the item until `until`, which must be before a question ends, and returns `{ deferCount, friction }` |
| `POST /v1/hub/needs-you/delegations` | Asks the caller's Athena or a workspace member for context                                                 |
| `POST /v1/hub/needs-you/returns`     | Brings the item back now                                                                                   |
| `POST /v1/hub/needs-you/context`     | Answers another person's request                                                                           |

- **Repeated deferrals push back.** Each `needs_you_hold` row tracks `defer_count`,
  `last_deferred_at`, and `last_defer_reason`. Returning an item keeps `defer_count`, so deferring
  it again continues the count. Using `DEFAULT_DEFERRAL_THRESHOLDS` in
  `domains/planning/src/deferral.ts` (configurable while product decision D6 remains open):
  - `warn`: from the 3rd distinct item deferred within the last 24 hours (`decisionDailyThreshold:
3`). The web notice mentions the 24-hour count.
  - `reason_required`: from the 3rd deferral of the same item (`itemDeferralThreshold: 3`). Without
    a `reason`, the route returns 409 (`defer_reason_required`) and leaves the item in the queue.
    Web rolls back the optimistic removal and asks for a reason. The reason stays private to the
    owner inside `needs_you_hold.last_defer_reason`.
  - Needs you reads expose each item's own `deferCount` so the UI warns once an item is one deferral
    away from the threshold. A `context_request` shows the recipient's own count, never the asker's.

- **Athena** reads Docket in a session limited to Docket's own read tools. Her closing message
  becomes the item's `context`, read from the session, with the web links it cites as `sources`.
- **A member** must be active in the item's workspace and able to see its Task. The request appears
  in their own queue as `kind: 'context_request'`, built from the asker's live item, so it goes
  away when that item is settled. Their answer becomes `context`. They cannot decide the item.
- **Without an answer** the item returns with `contextUnavailable`: after an hour for Athena, a day
  for a person, or halfway to a question's deadline when that is sooner. A later answer still
  attaches.
- **Holds untouched for 30 days** are deleted by the lifecycle sweep.

## In flight

Running, pending and waiting agent sessions with their current step. A session waiting on the
caller carries `questionId`, which points at its item in Needs you. The question is shown only
there.

`claims` lists the Tasks agents took from the work queue through `next_work` and still hold, such as
Claude Code on a laptop. Those agents run outside Docket, so they have a claim and no session. A
claim idle for 30 minutes is left out because the Task is back in the queue. `latticeQueued` counts
the caller's Tasks labeled `lattice` that wait for a free slot on their machine.

## What changed for you

Personal, not the workspace firehose (`/hub/stream`) or the audit log (`/hub/activity`). It reads
`event_recipient`, so it only contains events that concern the caller, drops the caller's own
actions, and applies Task visibility. Events group into stories with the same episode grouping
the activity highlights use (`groupSubjectEpisodes` in `domains/athena/src/digest-episodes.ts`).

Stories rank by consequence: relevance (awaiting you, mention, assignment, owned, participant,
followed), raised when a status Update set the subject at risk or off track, or an agent failed,
blocked or let a question expire. Ties go to the busier, then the newer story. Each story carries
a short `headline` in the newest event's own words. The top story is the brief's headline on every
client.

Before the first read the window is the last 24 hours. `PUT /v1/hub/since` moves the marker
forward only and clamps future instants to now, so every device shares one boundary.

## What stays separate

These answer different questions and are not duplicates:

- `/hub/stream`: everything in the workspace, for browsing.
- `/hub/activity`: the audit log (web Inbox).
- `/hub/highlights` and `daily_digest`: "what did I do", narrated per day and emailed.
- `notification`: the inbox, with its own read state.

## Clients

- **Web Today** reads `/hub/today`, whose approvals derive from Needs you, and matches each one to
  its Needs you items by Task. The row's menu defers all of them or asks for context on them, and
  shows any `context` in full, then the `resources`, which open in the Library's side panel. `context_request` and
  `blocked` items are their own group, Asked of you, each with a reply box under the question.
  `review` items have rows of their own too, with the whole summary, Mark done and Send back.
  Its Working section lists running sessions and `claims` as one set of rows, refreshed every 15
  seconds, and leaves out sessions whose question or result already waits in Needs you.
- **MCP `brief`** returns `needsYou` (up to 20) and `changed` (top 5 stories) beside the day plan.
- **Android** Home, Needs you widget and Brief widget read Needs you, Working and Since, and mark
  Since read through the server marker.
