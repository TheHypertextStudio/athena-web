/**
 * `time/commands` — transactional writes to the personal Time Ledger.
 *
 * This barrel re-exports the public command API from cohesive submodules under `./commands/`:
 * `create` (live timer & historical creation), `lifecycle` (start/pause/stop), `records`
 * (read/edit/repair/remove), and `metadata` (contexts, allocations, and categories). Authorization
 * lives in {@link ./access}, and public serialization comes from {@link ./read-models}.
 */
export { createTimeRecord } from './commands/create';
export { pauseTimeRecord, startTimeRecord, stopTimeRecord } from './commands/lifecycle';
export {
  addTimeContext,
  createTimeCategory,
  removeTimeContext,
  replaceTimeAllocations,
} from './commands/metadata';
export {
  addHistoricalInterval,
  getTimeRecord,
  removeTimeRecord,
  repairHistoricalInterval,
  updateTimeRecord,
} from './commands/records';
