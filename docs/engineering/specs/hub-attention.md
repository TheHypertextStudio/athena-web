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
'decision'`) and agent questions (`kind: 'question'`, an `agent_elicitation`). Time-sensitive
questions come first by expiry, then everything by when it was asked. Decisions are answered at the
existing proposal decision routes; questions at `POST /v1/me/elicitations/:id/answer`.

`/hub/today` `needsAttention.approvals` lists the Tasks behind this queue (`needsYouTaskIds`), so
Today and Needs you can never disagree. A session with nothing proposed is not an approval.

## In flight

Running, pending and waiting agent sessions with their current step. A session waiting on the
caller carries `questionId`, which points at its item in Needs you. The question is shown only
there.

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

- **Web Today** reads `/hub/today`, whose approvals derive from Needs you.
- **MCP `brief`** returns `needsYou` (up to 20) and `changed` (top 5 stories) beside the day plan.
- **Android** Home, Needs you widget and Brief widget read Needs you, Working and Since, and mark
  Since read through the server marker.
