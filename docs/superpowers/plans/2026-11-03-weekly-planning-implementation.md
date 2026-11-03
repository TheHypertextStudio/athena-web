# Build the weekly planning loop

This plan is for the engineer implementing the [weekly planning design](../specs/2026-11-03-weekly-planning-and-report-design.md). They should deliver the accepted-week loop on the existing planning, calendar, task, and time systems. The [state machine](../../plans/weekly-planning-flow.mmd) defines the states. The existing `/plan` route is the product entry point. It already reads a generated week and daily planning data.

## 1. Establish the source contract

Audit `apps/api/src/routes/schedule-week.ts`, the weekly scheduler service and persistence, `domains/planning/src/daily-plan-flow.ts`, the accepted daily-plan routes, task completion history, and the time ledger. Record which objective outcomes and report measures each source can support without guessing. Preserve the existing direct weekly generation endpoint for its current callers. Add a read-only proposal path that reuses the scheduler's placement result and returns a source revision or fingerprint. A preview must not write calendar blocks.

The first review gate is a contract test that proves a proposal leaves calendar rows unchanged and that a changed source calendar makes acceptance stale.

## 2. Store a person-owned week

Add a migration and Zod contracts in the planning domain for one person, one local week, and one scheduling timezone. Store a resumable draft, the immutable first acceptance, and append-only accepted revisions. Each accepted snapshot holds objective definitions, workspace references, task links, report-measure choices and targets, the availability window used in review, and stable scheduled block identities and minutes. Store the calendar and draft revision that acceptance checked. A task can have one primary weekly objective for that person-week.

The API should expose reads for the current or specified week, draft save, proposal, first acceptance, accepted revision, and report. Its writes must reject a stale draft or source revision with a stable Problem code. First acceptance must persist the exact reviewed schedule and its commitment in one transaction. A retry after a timed-out accept must return the accepted week without duplicating blocks or versions. Existing workspace authorization applies to every linked object.

## 3. Build the planning screens

Add the weekly route inside the existing focused planning shell. Use shared `@docket/ui` controls and the typed TanStack Query layer. Start with the seven-day allocation chart, four or fewer suggested objectives when there is evidence for them, and visible unscheduled work. Let the person edit objectives, task links, schedule, and selected report measures before Review week. Keep a saved draft across reloads. Review names the objectives and end conditions, seven-day schedule, unscheduled work, and selected measures. Start week accepts what the person reviewed. A stale proposal returns to review with a clear reason and keeps the person's edits.

An accepted week shows the same chart and objectives with recorded progress. Adjust week creates a revision draft and requires a second acceptance. Today offers a route into planning for an unplanned week without blocking daily planning. The weekly route must not automatically mark a week accepted.

## 4. Compute and present the report

After the local Sunday ends, derive the report from the first accepted week, later accepted revisions, accepted daily-plan history, task completion evidence, and the time ledger. Return each value with source references, calculation version, and an unavailable state when evidence is missing. Show objective outcomes before selected measures. Show a measure verdict only when its target and evidence exist. Show the original commitment and relevant revisions when a changed plan affects the result. Athena may summarize this read-only report with source links; it must not write outcomes.

If the person never accepted a week, show recorded work and the next planning action. Do not manufacture objective results or measure verdicts. Keep the seven-day time chart in both report paths.

## 5. Verify the complete loop

Use domain tests for acceptance, revision history, task-link attribution, week boundaries, and report calculations. Use API integration tests for stale proposals, idempotent acceptance, workspace visibility, missing evidence, and no-plan reads. Use the existing authenticated UI verification procedure in `docs/engineering/ui-verification.md`; seed work through the API, capture desktop and phone in both themes, then reset the shared dev database. Check keyboard operation and 320px overflow. Run affected package typecheck, lint, tests, and builds with bounded concurrency. Update the public planning documentation and `docs/WORKLOG.md` in the same feature slice.

The first production slice is complete only when a person can draft, review, accept, revisit, revise, and receive a sourced report from real data. The annual-goal editor and a generic rollup index remain separate decisions. A report query that exceeds its budget or a second reader requiring the same aggregation would justify revisiting the index.
