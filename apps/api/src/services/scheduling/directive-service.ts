/**
 * `@docket/api` — the daily loop, wired to real rows.
 *
 * @remarks
 * Reads the day's blocks, computes posture, materializes check-ins, re-cuts the day when it
 * drifts, and drives the end-of-day review to a close. The pure decisions all live in
 * `day-loop.ts`; this barrel re-exports the cohesive modules under `./directive/` where they
 * meet the database.
 *
 * **The boundary this module is on the wrong side of, deliberately.** Per
 * `docs/engineering/specs/curfew-integration.md` §0, the directive feed is generic: it publishes
 * a posture, a reason, at most one narrowing recommendation, and the gates a day is waiting on.
 * It never publishes an enforcement instruction and never names a consumer. Grep this module and
 * `./directive/` for any product name and you should find none; the same is true of every type
 * they return.
 */
export type { DayContext, DirectiveReadOptions, LoadDayContextInput } from './directive/context';
export { loadDayContext } from './directive/context';
export type { DirectiveAcknowledgmentReceipt, RecordAcknowledgmentInput } from './directive/feed';
export {
  computeDirective,
  listDirectiveAcknowledgments,
  recordAcknowledgment,
} from './directive/feed';
export type {
  AcknowledgeAgendaResult,
  DecideMorningProposalInput,
  MorningDecisionResult,
} from './directive/day-start';
export { acknowledgeAgenda, decideMorningProposal, readDayStart } from './directive/day-start';
export type { RespondToCheckInInput } from './directive/check-ins';
export {
  checkInPrompt,
  countAnsweredCheckIns,
  ensureCheckIns,
  readCheckIns,
  respondToCheckIn,
} from './directive/check-ins';
export type {
  ReorganizeDisplacedOutcome,
  ReorganizeMoveOutcome,
  ReorganizeOutcome,
} from './directive/reorganize';
export { reorganizeRemainingDay } from './directive/reorganize';
export type {
  AnswerReviewPromptInput,
  ConfirmTomorrowInput,
  ConfirmTomorrowResult,
  DisposeReviewItemInput,
} from './directive/review';
export {
  answerReviewPrompt,
  confirmTomorrow,
  disposeReviewItem,
  readDayReview,
} from './directive/review';
