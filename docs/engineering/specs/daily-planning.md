# Daily planning

This document is for engineers changing the morning planning flow. They should preserve the distinction between intended work, accepted revisions, and the time ledger when they edit Today, planning, or recovery.

Today is the default home. Its daily-plan card links to `/plan/day?date=YYYY-MM-DD` and names the saved state: Plan day, Resume planning, or Adjust today. After 3 p.m. in the Hub timezone, Today also offers Plan tomorrow. Weekly `/plan` stays in the application layout. Legacy `/plan?view=day` links redirect to the daily activity while preserving the date and recovery parameters.

The `(activity)` layout authenticates and hydrates planning without mounting `AppShellFrame`. Both layouts use the same identity reconciliation hook and private-state purge boundary. Activities receive workspace vocabulary, typed queries, offline ownership, and task creation without the application sidebar, document tabs, command palette, or global rails. Activity entry and exit links use `DocketLink` with `navigation="activity"`. This mode follows the router without warming a workspace page or prefetching its RSC payload. Offline document navigation remains under the shared navigation and service-worker boundaries. Their initial reads use its destination before the browser commits the address. Offline activity reads use the browser address when a cached document represents another date. Cross-context navigation never swaps pages beneath the wrong shell. The service worker keeps planning and application fallback documents separate.

The shared immersive shell centers a contained workspace on the canvas. It keeps activity navigation and primary actions visible while its content scrolls. The footer occupies its own space outside the timed canvas. Work and Agenda panels can be shown alone or together. Hiding a panel retains its mounted edits; narrow windows stack visible panels. The target date, stage navigation, and saved exit to Today are the activity's navigation.

The shell header, planner body, and footer use a sixteen-pixel phone gutter and a twenty-four-pixel wider gutter. Work cards use the shared row container query to move controls below the title when the row is narrower than 24rem. This does not remount the title editor. The planner wraps SchedulingCanvas in a rounded shared Surface. An agenda with no all-day content hides its header while keeping the measured node mounted so ResizeObserver can track later content. Calendar presentation and supplied all-day context retain their headers. Timed geometry and pointer coordinate calculations remain unchanged.

This component diagram shows the independent route layouts and their shared identity boundary.

```mermaid
flowchart TB
    Identity[Authenticated identity boundary] --> Activity[Activity layout]
    Identity --> App[Application layout]
    Activity --> Daily[Daily planning workspace]
    App --> Today[Today]
    App --> Weekly[Weekly planning]
```

The daily flow has four screens: Review yesterday, Plan today, Review plan, and Confirmation. Review yesterday also collects unresolved commitments from earlier days in one list. Plan today combines editable selected work with a timed agenda. Add work opens a separate search view and the existing task composer. Creating a task in another workspace adds it to the draft without leaving planning. Review plan keeps the agenda and editable work together. Athena can supply a short qualitative assessment asynchronously; confirmation does not wait for it. Confirmation does not start a timer. Its Start action does.

The state machine is:

```mermaid
stateDiagram-v2
    [*] --> Unplanned
    Unplanned --> Draft: save draft
    Draft --> Draft: edit or resume
    Draft --> Accepted: confirm
    Accepted --> Draft: adjust or mark block not started
    Draft --> Revised: confirm adjustment
    Revised --> Draft: adjust again
    Revised --> Revised: confirm adjustment
```

`GET /v1/daily-plan/day/:date` reads the draft, accepted history, current visible task state, prior unfinished work, agenda, and recorded human intervals in the Hub timezone. `PUT /day/:date/draft` saves selected tasks and timed sessions without changing the accepted plan. It rechecks current task visibility on every save. `POST /day/:date/confirm` takes the saved draft as the original commitment or appends an accepted revision. The selected-task projection also updates legacy `daily_plan_item` rows so Today and older clients read the accepted work. Each accepted session enters the shared agenda with a session id. A task may appear in two sessions without becoming two selected tasks.

Planned time is minutes of daily work. It is separate from a workspace task estimate, which can be points. A block can allocate time to several tasks. The time ledger remains the only source of recorded time. Completing a time interval does not complete its task. The Done action for a missed block opens exact-time entry with the planned bounds and task prefilled; the person can correct those bounds before saving. Not started removes the missed flexible block and proposes future placement. Still working preserves a manual continuation from the current time. Work that cannot fit remains under Unscheduled and preserves fixed events and pinned blocks. Confirming that revision offers Undo, which appends a restoring version rather than rewriting history. The older cadence sweep does not auto-reorganize a day with an accepted daily plan.

The planner autosaves drafts after edits and saves on stage transitions. A failed save leaves the edit visible and exposes Retry. Task titles use the in-place editor in both planning and Today; task details have a separate action. Calendar placement has drag and explicit Schedule, Move, Duration, and Unschedule controls. The timed rectangles scale with duration. Short-block details appear outside the rectangle.

The work list has its own order. Dragging a task onto another row, or choosing Move earlier or Move later, changes the intended sequence and the stored `sort` values. It does not change the task's priority, planned duration, or timed sessions. A separate drag onto the agenda places time. Confirmation projects the selected order into Today's existing daily-plan items. The day read includes project names only when the caller can view the project, and the row leaves that label out when no visible project exists. Review plan puts the agenda first in visual and reading order at every width, with confirmation outside the optional panels. Selected work remains directly editable in a secondary column. Workday settings collapse during review, and task cards have one scheduling and movement menu. Planning exposes editable bounds when no work schedule exists.

The unresolved-work read is limited to the most recent 100 older plan items. Review decisions are stored per older plan item. Backlog keeps the task out of future carryover prompts, Today adds it to the draft, and Another date creates a future daily item without changing the older accepted version. Athena uses the selected owner runtime to assess the visible plan and propose up to three missing project tasks. A person must open the task composer and add a proposal; Docket never creates it silently. Stale assessment responses are discarded after draft edits. Work creation uses the existing task composer, and manual planning remains complete without Athena.

`POST /v1/daily-plan/day/:date/proposal` is read-only. It returns the proposed snapshot, task reasons and duration sources, fixed intervals, buffer minutes, unplaced reasons, and calendar differences. Explicit daily commitments precede eligible assigned due work and project/backlog suggestions. Dependency checks include unfinished blockers outside the chosen day. Edited Planned time precedes a minute estimate, recorded history, and an editable 45-minute default. A point estimate never supplies minutes.

The pure proposal service groups short related tasks and splits long work across free segments. It preserves fixed events, protected time, manual placements, pinned blocks, elapsed sessions, and actual work. It uses the remaining day and chosen finish time. A saved work schedule supplies availability; absent schedules produce visible editable start/finish bounds. The default buffer reserves 15% of free work time. Start, finish, buffer, sequence, and duration edits produce an agenda preview rather than changing the accepted plan.

New suggestions must fit their complete remaining budget after the buffer and dependency checks. A skipped blocked or oversized suggestion consumes no capacity, so a later shorter task can fit. Existing draft tasks and preserved allocations remain commitments even if Docket originally suggested them. Their unplaced reasons remain visible. The 230-task regression verifies that a sixty-minute window with the default buffer proposes one forty-five-minute task and that a full calendar proposes none.

The calendar read carries optional `blocksTime` through both the layered item and legacy agenda contracts. Provider transparency and working-location type determine that fact without exposing the raw provider payload. Transparent events and working locations remain visible but consume no capacity; opaque or missing metadata remains busy. This follows [Google's Events contract](https://developers.google.com/workspace/calendar/api/v3/reference/events). All-day context appears above the timed canvas, and only busy events participate in placement validation or Now selection. Workday settings stay closed until requested. The open disclosure names the configured timezone and missing schedule condition.

Draft writes carry `expectedRevision`. The database compares that value atomically and rejects stale writes with HTTP 409. Confirmation carries the revision returned by the completed draft save and checks it before accepting the snapshot. Legacy bodyless confirmation remains compatible. The planner queues its saves, flushes them before proposing, retains failed edits, and lets a person inspect and explicitly choose the saved version after a conflict. Accepting a plan creates immutable history; undoing an accepted adjustment appends a restoring version.

Confirmation stamps `day_directive.agenda_acknowledged_at` in the same transaction as the accepted version. The first release timestamp survives later revisions. Directive and day-start reads also recognize the original acceptance timestamp of older daily plans that lack that stamp. A confirmed empty day releases the gate without requiring a weekly planning run. Legacy bodyless confirmation and draft writes without `expectedRevision` remain compatible; current clients send the revision for both writes.

The legacy directive agenda still reports native calendar blocks. Today and the shared daily agenda read accepted daily sessions. `POST /v1/directive/reorganize` rejects an accepted daily plan with HTTP 409 (`accepted_plan_requires_revision`) and directs the caller to preview a daily proposal. Legacy item timebox PATCH and DELETE requests return the same problem code to preserve the accepted sessions. Status and sort updates remain compatible. The morning decision endpoint also rejects legacy edits after daily acceptance. The cadence sweep excludes accepted days from automatic reorganization. Weekly days without an accepted daily snapshot keep their existing behavior.

Task placement and duration provenance distinguish human choices from generated values. `durationResolved` marks the budget from a generated proposal so later recorded work does not replace that commitment with a fresh estimate. A new task's unresolved 45-minute value gives way to its explicit minute estimate or recorded history. Current and future allocations reserve their own intervals within a grouped block. Actual ledger overlap subtracts time already recorded within those intervals so recorded work neither creates a duplicate block nor consumes the same budget twice.

Today derives Now and following work from individual accepted allocations. Recorded intervals and completed tasks remove work from execution without rewriting commitments. Fixed events take precedence over the next task unless work is already active. An active day shows Plan and Now before the attention backlog. Unplanned days keep attention first, and approvals remain visible in both states. An accepted-plan edit enters the planner rather than invoking legacy inline timebox writes.

Accepted shared-agenda entries retain their session identity. Legacy inline bounds controls and item removal cannot mutate them; Adjust plan opens the revision flow. The API rejects legacy adds, timebox edits, and removal on accepted days with `409 accepted_plan_requires_revision`. A pending deferral guards confirmation and navigation, applies removal against the latest draft only after success, and retains the edited task on failure.

## Planning usage data

Docket records what happens to planned work so planning can respond to habits such as repeated deferral. Each decision writes one `planning_event` row (`hubId`, `userId`, `date`, `taskId`, `organizationId`, `kind`, `destinationDate`, `at`). The kinds are `deferred`, `removed`, `carried_over`, `completed`, `added`, `reopened`, and `timeboxed`. The row's date is the day the task was planned for.

- `POST /v1/daily-plan/day/:date/defer` puts the task on a later day, once, and records `deferred` with that destination in the same transaction. See Deferring.
- `DELETE /v1/daily-plan/day/:date/deferrals/:taskId` undoes a deferral: the task returns to the day it left and the `deferred` event is deleted. On an accepted day only the later day's item is removed.
- `PUT /day/:date/draft` records `removed` for each task the save drops, except a task already deferred from that day, because that save is the same deferral.
- The review of earlier work records `deferred` for Another date, `carried_over` for Today (destination: the review day), `removed` for Backlog and `completed` for Done, in the review's transaction.
- Marking a plan item done, through `PATCH /v1/daily-plan/:id` or `plan_day`, records `completed` once. `plan_day` also records `added`, `removed`, `reopened`, and `timeboxed` for its applied legacy edits.

`GET /v1/me/planning/stats?days=N` (default 14, at most 90) returns one entry per day ending today in the Hub timezone, with distinct planned, completed and deferred tasks, and the tasks deferred on two or more of those days. Planned counts the original accepted commitment plus any task with an event that day. Completed also counts a planned task whose `completedAt` falls on that day, so completions made outside planning still count. `plan_day` returns the last seven days as its `planning` field. The data is private to the person: only their own session or token reads it, and no workspace or admin surface does. Migration `0202` backfills events from review decisions and from tasks dropped between an accepted plan's original and current revisions.

## Deferring

Web's Defer, on Today's Now card and on unscheduled work in the planner, sends no `targetDate`. Docket moves the task to the first workday after today (or after the day it leaves, if that is later) with room for its planned minutes. The minutes come from the day's plan, else the task's estimate, else 45. Room is the day's working hours, less calendar commitments, less the minutes already planned there; work already on that day's calendar counts once. A workday is one with saved working hours, or Monday to Friday when the person has saved none. If no day in the next two weeks has room, the task goes to the day with the most. Unless the day's plan is accepted, the item leaves the day in the same transaction and keeps its place for Undo.

The response names the destination and a friction level, counted from the person's own `planning_event` rows and plans, including the deferral being made:

- `none`: the notice says where the task went and offers Undo.
- `warn`: more than 30% of the work was deferred on at least three of the last five days. The same notice adds that in one sentence.
- `reason_required`: the task is being deferred from a third different day. Without a `reason` the request returns 409 (`defer_reason_required`) and moves nothing. Web asks for one of Blocked, Not important right now, Needs more information or Other, with a comment that Other requires. The reason is posted on the task as a comment, so this notice offers no Undo.

A client that sends `targetDate` chooses the day itself. Its request always moves the task, leaves the original day alone, and returns the level without requiring a reason. The rules and configurable defaults live in `domains/planning/src/deferral.ts` (`DEFAULT_DEFERRAL_THRESHOLDS`: `windowDays: 5`, `heavyDayShare: 0.3`, `heavyDaysForWarning: 3`, `itemDeferralThreshold: 3`, `decisionDailyThreshold: 3`). Those defaults apply while product decision D6 remains open; callers may pass custom `DeferralThresholds` to `deferralFriction`, `decisionDeferralFriction`, and `loadDeferralFriction`.

## Release acceptance

Release acceptance runs the daily-planning browser journeys as part of the release suite that `apps/web/playwright.config.ts` selects in CI. This adds sixteen cases to the existing single browser worker and adds no workflow trigger or runner. The October 6 local artifact run took about five minutes for these cases, including signup rate-limit waits and visual evidence. The signal belongs on each delivery because the planner spans confirmation, recorded work, and accepted-history mutations.
