# Weekly planning and report

This design is for the Docket designer and engineer building the first cross-workspace weekly loop. They should implement the accepted-week path and its no-plan fallback without changing the existing daily planner's acceptance or time records.

## Decision

Docket should propose a week, ask the person to accept a small set of objectives and a schedule, keep that accepted plan visible during the week, and show an evidence-backed report afterward. The week belongs to the person's Hub. Each objective belongs to a workspace, including a personal workspace. The report shows objective outcomes first and optional measures second. It does not combine them into a moral score.

The [state machine](../../plans/weekly-planning-flow.mmd) shows the planning, revision, and report states. A check-in reads the active week; it does not create a separate weekly state. A person can still use daily planning without accepting a week. Docket keeps offering a suggested week and labels the eventual report as unplanned.

## The week the person sees

On Monday, November 2, 2026, a person with LVBT, Hypertext Studio, and Personal work opens `/plan`. The opening screen shows four suggested outcomes, each workspace, the work contributing to it, 75 of 98 available hours allocated across seven days, and two unscheduled tasks. The 98-hour window is this person's saved availability, not a product default. This person also chose a 95% time-use target. A person with a 35-hour workweek sees their own window and chosen measures.

The person can remove, rewrite, or add an objective, attach relevant tasks, and change the week’s schedule. Each accepted objective has an observable end condition: completion of linked work, a numeric target with a unit, or a person-confirmed outcome with a source link. A task contributes to one primary weekly objective per person-week, so time and completion do not count twice. An objective can link to an existing workspace initiative or project. The link does not create a new hierarchy level or change who owns the underlying work.

The primary action is **Review week**. The review shows the resulting seven days, unscheduled work, objective end conditions, and the chosen report measures. **Start week** accepts the proposal. A person who does not want to edit can accept the suggested week in one review. A person who leaves can return to the saved draft. Docket repeats the invitation in Today without blocking daily work or silently accepting a plan.

An active week keeps the same day chart and objectives available at any time. Check in shows what has been recorded or completed, what is still planned, and the next decision. Adjust week opens a revision draft. Accepting a revision appends a new version; it does not replace the original commitment or rewrite past time. The interface distinguishes the original target from the current plan when that distinction matters.

The report opens after the local Sunday ends. Its first section says which accepted objectives were met, missed, or still need a person’s outcome. It then shows the selected measures and their chosen targets. The seven-day time chart remains available as supporting detail. Athena may write a read-only summary from the same evidence, with links back to tasks, accepted plans, and time records. Athena cannot invent a result or change the report.

## Success measures

The starting set has three optional measures. People choose which to include and can change targets before acceptance. None changes an objective's outcome.

| Measure              | Result and evidence                                                                                                                                                                                                      | Missing evidence                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Time use             | Recorded human work minutes inside the person's saved working windows divided by available minutes. The report shows the numerator and denominator with the percent.                                                     | Show “Time not recorded” rather than treating untracked time as zero work.                      |
| Daily follow-through | Accepted daily task commitments completed on their intended day, divided by accepted daily task commitments whose day has ended. A moved task remains visible as moved; it is not quietly removed from the denominator.  | Show “No accepted daily plans” when the person did not make them.                               |
| Schedule changes     | Count of person-accepted daily or weekly revisions that changed placement or duration. One accepted revision counts once even when it moves several blocks. Automatic suggestions count only if the person accepts them. | Show the count only when revision history is available; never infer it from the final calendar. |

The initial suggestion is objective outcomes plus these three measures, with no fixed targets for optional measures. The person may set a target such as 95% time use or at most six schedule changes. Docket does not assign a universal utilization goal. A report marks a selected measure as met or short only when the person saved a target and the evidence is complete. Without a target, the report shows the observed value without a verdict. Missing evidence shows unavailable. The report does not show an overall letter grade or a single composite score.

## Data boundary

The current weekly scheduler already has a dry-run response. Its normal `POST /v1/schedule-week` writes calendar blocks immediately, and `schedule_run` records generation and coverage. Neither is an accepted weekly commitment. The new flow needs a durable person-week draft and immutable accepted revisions containing objective definitions, task links, chosen measures and targets, available-window snapshot, and the accepted schedule's stable identities and minutes. `schedule_run` stays as placement provenance.

Review uses a proposed schedule without writing blocks. Start week persists the exact reviewed proposal and its commitment in one transaction. The server checks that the source calendar and draft revision still match. If either changed, the person sees the new proposal before accepting; Docket never silently swaps the reviewed schedule. Existing direct generation remains available to older callers until they migrate.

The report reads the original weekly acceptance, later accepted revisions, accepted daily-plan history, current task state with completion timing, and the time ledger. It does not derive recorded work from scheduled blocks or infer success from estimated task minutes. Each displayed number has a source and a calculation version. A report can be recomputed when late evidence arrives, but it preserves the accepted baseline. The report is a derived view rather than a new universal rollup index.

The annual-goal editor is outside this slice. An objective may link to an existing initiative now. A dedicated annual goal and general rollup primitive become justified when the product has a second concrete reader that cannot use the week-specific projection.

## States and acceptance

The first build must cover suggested draft, edited draft, stale proposal, accepted week, midweek revision, report, and a week without acceptance. Empty work and missing availability still lead to a useful review. The person can accept a week with no objectives, but the review names that choice. A failed save retains edits and offers Retry. A missing time ledger produces an unavailable measure, not a negative result.

The product uses Docket's focused activity shell, IBM Plex type scale, shared controls, and both app themes. The day allocation chart remains the visual anchor in Plan and Check in. The Report leads with objective outcomes. Desktop and 390px phone screenshots must show each major state in light and dark; 320px must have no horizontal overflow. Keyboard users must be able to complete the same loop. All interactive targets meet the 40px phone minimum and AA text contrast.

## Alternatives and open evidence

The design rejects using `schedule_run` alone as the commitment because a scheduler run can happen without the person's acceptance and can be regenerated. It rejects a single overall score because it would impose a value system on people with different work patterns. It rejects a new generic rollup index for the first slice because the report has one known reader and a bounded person-week query.

The current task and daily-plan data need an implementation audit before promising automatic numeric outcomes. If completion timing or historical task associations cannot support a selected measure, the first release must show that measure as unavailable or gather an explicit person-confirmed outcome. It must not backfill success from the current task state alone. A later performance trace could justify a shared rollup index if this bounded query becomes expensive across multiple readers.

The authenticated `/plan` route owns the weekly interface. It must render the state that applies to the signed-in person from persisted data. Screenshots used for acceptance must come from that route with seeded records, not a detached preview.
