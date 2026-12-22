# Proactivity audit: where work waits on a person

The goal is throughput: tasks finished per hour. That depends on how fast work gets into Docket and
how fast something picks it up. This audit measures both, follows every path in and out, and ranks
the ten changes that remove the most waiting. It covers the server and web app at `7472bb4ea` and
does not cover the Android app.

## What the numbers say

Measured on 2026-12-22 for the previous 30 days (720 hours), in the two workspaces that hold product
work, Hypertext Studio and Reasonable Tech Company.

| Measure                               | Result                             |
| ------------------------------------- | ---------------------------------- |
| Tasks created                         | 83, or 0.115 an hour               |
| Hours in which any task was created   | 8 of 720                           |
| Created in the single busiest hour    | 40                                 |
| Tasks finished                        | 5 of those 83, or 0.007 an hour    |
| New tasks still open with no assignee | 55                                 |
| Tasks labeled `agent-ready`           | 0. Neither workspace has the label |
| Commits on `main` in this repository  | 232 (`git log --since=2026-11-22`) |

Three things follow.

1. **Finished work is not recorded.** 232 commits landed in this repository alone while Docket saw
   five tasks finish across both workspaces. Work is being done without its task being closed.
2. **The agent queue has nothing in it.** An agent can only be given a task that is delegated to it
   or labeled `agent-ready` (`apps/api/src/services/work-queue.ts:270`). Docket does not create the
   label, and nobody has.
3. **Work arrives in batches.** All 83 tasks came in during eight separate hours. Nothing brings work
   in between those sessions.

### How this was measured

These figures came from the `list_work` MCP tool, filtered to work updated in the last 30 days.
Creation times were read from the task ids, which are ULIDs. "Finished" counts tasks in a completed
state. Archived tasks are not included.

Three figures the audit asked for are not here: the split between people and agents, the time from
created to first action, and the time spent waiting in Needs you. They need the production database.
[`scripts/throughput-report.sql`](../../scripts/throughput-report.sql) reports all of them, and it
returns counts and medians only. It has been run against a development database, not production:

```
psql "$DATABASE_URL" -X -f scripts/throughput-report.sql
```

## How work gets in

| Path                | What waits on a person                                                                                                                                                              | What could remove it                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Quick capture       | Typing it. The task is created at once                                                                                                                                              | Nothing. This path is fine                         |
| Agents over MCP     | Asking the agent to file it. `organize` and `capture` then create the tasks                                                                                                         | Nothing to file, but see the queue below           |
| Email               | Turning it on for a mailbox (`lib/email-to-task/sweep.ts:175`), then accepting each suggestion. The two shipped rules only archive and dismiss (`lib/automation/rules-store.ts:62`) | A shipped rule that accepts high scores            |
| Calendar            | Nothing, once a calendar is connected. Events make their own tasks (`services/event-tasks/generate.ts`)                                                                             | Already automatic                                  |
| Chat import         | Reviewing the plan canvas for every import, even one that needed no repair (`services/chat-import.ts:87`)                                                                           | Create directly when no item needs checking        |
| Phone notifications | Opting in (`routes/me-notification-triage.ts`)                                                                                                                                      | Offer it during setup                              |
| GitHub              | Everything. A merged pull request becomes an activity entry (`packages/integrations/src/github.ts:222`) and changes no task                                                         | A rule that closes the task the pull request names |
| Templates           | Applying one. Recurring schedules then run without help (`routes/cron.ts:307`)                                                                                                      | Already automatic after setup                      |

## How work gets out

| Path                 | What waits on a person                                                                                                                            | What could remove it                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| A person             | Planning the day. Docket proposes the plan                                                                                                        | Nothing                                          |
| Connected agents     | Labeling or delegating each task (`services/work-queue.ts:270`), and telling an agent to call `next_work`                                         | A workspace setting that opens the queue         |
| Athena               | Assigning the task, then approving its changes. The default is to ask first (`agent/principal-preferences.ts:41`, `agent/approval-policy.ts:113`) | Allow reversible changes by default. Undo exists |
| Lattice              | Adding the `lattice` label (`agent/lattice-routing.ts:122`). One job runs per machine (`agent/lattice-routing.ts:35`)                             | Route `agent-ready` work when a machine is idle  |
| Work sent for review | A person closing it. `needs_review` leaves the task started and out of the queue (`services/work-queue.ts:449`)                                   | Athena checks the result against the task first  |
| Blocked work         | A person editing the task. It stays out of the queue until then (`services/work-queue.ts:221`)                                                    | Turn the blocker into a question in Needs you    |

Undecided proposals expire after 14 days (`agent/proposal-retirement.ts:25`) and email suggestions
after 30 (`lib/email-to-task/lifecycle.ts:20`). Waiting work is dropped, not finished.

## Production is missing the parts that act on their own

As recorded on 2026-12-21, production has no Athena model, no Google sign-in and no connectors.
`apps/api/wrangler.jsonc` also sets `ATHENA_ASYNC_RUNNER_ENABLED` to `false`. So the email, calendar
and Athena rows above do nothing for a person using clearthedocket.com today. The scheduled sweeps
run from a separate Worker, `docket-athena-runner`, last changed on 2026-11-18. It has to be deployed
again to pick up sweeps added since.

## What changed since the October audit

Compared with [the assistant capability audit](2026-10-16-athena-capability-audit.md):

| October finding                         | Now                                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Coordinating delegated work was partial | Changed. `next_work` and `submit_work` give out one task per agent, and Today lists what each one holds    |
| Lattice could run delegated work        | Labeled tasks now route by themselves. A run on a real paired machine has not been observed                |
| No consistent decision brief            | Partly changed. A Needs you item can be put off, handed to Athena or a teammate, and returned with context |
| Calendar ownership was partial          | Events now make tasks from a template                                                                      |
| Follow-through on a promise             | Not changed. Nothing records who owes the next step or when to check                                       |
| Gmail replies and follow-up             | Not changed. Mail actions are still archive, read, trash and labels (`lib/automation/handlers.ts:110`)     |
| Messaging, personal routines, phone     | Not changed                                                                                                |

October put follow-through first. The measurements put the agent queue and recording finished work
ahead of it, because work is already being done and Docket neither hands it out nor sees it end.

## Ten changes, in order of effect

The effects are estimates from the table at the top, not measurements.

### 1. Close a task when its work lands

Done. See `apps/api/src/services/landed-work.ts`. It needs a connected GitHub App.

Expected effect: finished tasks recorded per hour rise from 0.007 toward the rate work really lands.
Files: `packages/integrations/src/github.ts`, `apps/api/src/routes/event-sync.ts`,
`apps/api/src/lib/automation/rules-store.ts`, `apps/api/src/lib/automation/handlers-task-state.ts`.

> Finish the Docket task a merged pull request or pushed commit names. Recognize a Docket task link
> or id in the title, body or a `Docket-Task:` commit trailer. When the change reaches the default
> branch, move the task to its team's first completed state through the existing `task.setStatus`
> action, attach the link, and record who merged it. Ship it as an editable default rule. Only act
> when the person whose GitHub connection reported it may edit the task. A closed pull request that
> was not merged changes nothing. Test a merge, a close, a repeat delivery, a task in another
> workspace and a person without access.

### 2. Open the agent queue without a label

Done. See `apps/api/src/services/work-queue-pickup.ts`. Existing workspaces have to turn it on.

Expected effect: up to 55 unassigned tasks become available to agents at once, instead of none.
Files: `apps/api/src/services/work-queue.ts`, `apps/api/src/mcp/work-queue-tools.ts`,
`domains/identity-access` workspace settings, workspace settings in `apps/web`.

> Add a workspace setting for what agents may pick up: only work labeled or delegated (today's
> behavior, and the default for existing workspaces), or any open task that is unassigned, unblocked
> and has a description. New personal workspaces start with the second. Add an `agent-ready` label to
> every workspace so the first choice works too. Keep claims, permissions and priority order as they
> are. Report in `next_work` how many tasks were skipped for lack of a description, so an empty queue
> explains itself. Test both settings, a task without a description, and two agents asking at once.

### 3. Turn on what production lacks

Expected effect: email, calendar and Athena begin to bring in and finish work for people on the live
site. All three produce nothing there now. Files: `apps/api/wrangler.jsonc`,
`apps/runner/wrangler.jsonc`, production secrets.

> Give production an Athena model, Google sign-in and the Google connectors, turn on
> `ATHENA_ASYNC_RUNNER_ENABLED`, and deploy `docket-athena-runner` from the same commit as the API.
> Confirm each scheduled sweep answers 200, then connect one real calendar and mailbox and follow one
> event and one email to a task. The account owner has to supply the Google client and model key.

### 4. Let Athena make reversible changes without asking

Expected effect: removes one wait per Athena change in Docket. Files:
`apps/api/src/agent/principal-preferences.ts`, `apps/api/src/agent/approval-policy.ts`,
`apps/web` Athena settings.

> Make `routine_autonomy` the starting choice for new people. Athena then makes changes inside Docket
> that can be undone, and still asks before anything destructive or outside Docket. People who chose a
> setting keep it, and people who never chose are asked once. The registered agent also has to be
> allowed to act, since `decideUserOwnedToolExecution` uses the stricter of the two. Every change
> stays listed with Undo. Test each choice with a safe, a destructive and an outside action.

### 5. Send ready work to an idle Lattice machine

Done, except choosing how many jobs a machine runs at once. See
`apps/api/src/agent/lattice-routing.ts`. Not yet run on a real paired machine.

Expected effect: a paired machine works through the queue overnight without anyone starting an agent.
Files: `apps/api/src/agent/lattice-routing.ts`, `apps/api/src/agent/lattice-delegations.ts`.

> When a paired machine has a free slot and no `lattice` work waits, give it the next task any agent
> could take, using the same eligibility rule as `next_work` so the two cannot disagree. Let the
> person set how many jobs a machine runs at once. Stop routing to a machine after three failures in a
> row and say so in Needs you. Test a full slot, an idle slot, a failing machine and a task claimed by
> another agent first.

### 6. Check submitted work before asking a person

Partly done. A person now accepts finished work or sends it back from its row in Today, and the
changes reach the next agent (`apps/api/src/services/work-queue-handback.ts`). The automatic check is
not built.

Expected effect: fewer finished tasks wait for a person to close them. Files:
`apps/api/src/services/work-queue.ts`, `apps/api/src/routes/hub-reviews.ts`,
`apps/api/src/agent/assignments.ts`.

> When an agent submits `needs_review`, have Athena compare the summary and files with what the task
> asks for. If every point is met and nothing left Docket, close the task and list it as closed by
> Athena with Undo. Otherwise keep it in Needs you with the unmet points first. Never let the agent
> that did the work check it. Test a full match, a missing point, no stated criteria and Undo.

### 7. Turn a blocker into a question

Done. See `apps/api/src/services/work-queue-blocker.ts`.

Expected effect: blocked tasks return to the queue as soon as someone answers, with no task to edit.
Files: `apps/api/src/services/work-queue.ts`, `apps/api/src/services/elicitation-service.ts`.

> When an agent submits `blocked`, put its reason in Needs you as a question about that task. The
> answer is added to the task as context, and the task goes back in the queue. If the blocker is
> another task, add the dependency instead and let it clear by itself. Test both, an answer that comes
> after the task closed, and a second block on the same task.

### 8. Accept clear email requests automatically

Expected effect: more tasks created per hour once mail is connected. Files:
`apps/api/src/lib/automation/rules-store.ts`, `apps/api/src/lib/email-to-task/accept.ts`.

> Ship a default rule that accepts an email suggestion scoring 85 or more from someone the person has
> written to before. The task links to the email and can be undone from Today. Lower scores stay
> suggestions. Show the score cutoff in the mailbox's settings. Measure how many automatic tasks are
> undone, and raise the cutoff for that mailbox when more than one in five is. Test a known sender, an
> unknown sender, a score just under the cutoff and a duplicate thread.

### 9. Create clean chat imports directly

Expected effect: one fewer review per import. Files: `apps/api/src/services/chat-import.ts`,
`apps/web` import dialog.

> When a pasted answer is a valid block and no item needed repair, create the work and show it with
> Undo. When any item needed repair, or Athena drafted the items from prose, open the canvas as today.
> Test a clean block, a repaired one, prose and Undo.

### 10. Record what was promised and check on it

Expected effect: brings in work that is now remembered by hand. This is October's first
recommendation. Files: `packages/db/src/schema`, `apps/api/src/agent/assignments.ts`,
`apps/api/src/routes/cron.ts`.

> Let a task say who owes the next step, when to check and what counts as an answer. Athena suggests
> these from email and comments, and a person confirms each one. When the time comes, check for the
> answer, clear the wait if it arrived, and prepare a follow-up if it did not. Reuse assignment
> triggers for the timing. Test an answer before the date, no answer, a changed date and a canceled
> task.
