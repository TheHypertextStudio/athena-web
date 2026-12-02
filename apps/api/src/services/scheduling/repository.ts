/**
 * `@docket/api` — the scheduling service's only I/O.
 *
 * @remarks
 * Everything else in `services/scheduling/` is pure. This barrel re-exports the cohesive modules
 * under `./repository/` where the pure planner meets real rows: reading preferences, booked weeks,
 * and Time Ledger measurements, and writing generated weeks back as ordinary `origin = 'scheduler'`
 * calendar items.
 *
 * Two invariants are enforced across those modules rather than in the planner, because they are
 * about persistence rather than placement:
 *
 * 1. **The scheduler only ever deletes its own work.** A regeneration removes rows with
 *    `origin = 'scheduler'` for the week being replanned and nothing else, so a block a person
 *    dragged onto the calendar survives every future run.
 * 2. **Every generated row is attributable.** `origin`, `workShape` and `scheduleRunId` are set
 *    on insert, which is what makes "was this week actually generated, or hand-placed?" a query
 *    rather than a guess.
 */
export { loadActuals } from './repository/actuals';
export type { CalendarWeekBlock } from './repository/calendar-reads';
export {
  loadBusyItems,
  loadDayBlocks,
  loadOrganizationNames,
  loadWeekBlocks,
} from './repository/calendar-reads';
export type { PersistedBlock } from './repository/calendar-writes';
export {
  clearSchedulerBlocks,
  deferCalendarItemToDate,
  displaceCalendarItem,
  moveCalendarItem,
  persistPlannedBlocks,
} from './repository/calendar-writes';
export type { ResolvedSchedulingPreferences } from './repository/preferences';
export {
  hubsWithSchedulingConfigured,
  loadSchedulingPreferences,
  saveSchedulingPreferences,
} from './repository/preferences';
export {
  claimCheckInFire,
  ensureDayDirective,
  hasRunCovering,
  latestRunForWeek,
  loadCheckIns,
  loadDayReview,
  recordScheduleRun,
} from './repository/runs-and-day';
export { hubToday, weekBounds } from './repository/shared';
