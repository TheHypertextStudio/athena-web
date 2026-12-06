/**
 * `@docket/api` — the elicitation service: raising, answering, and expiring typed questions.
 *
 * @remarks
 * Thin barrel re-exporting all elicitation service symbols from focused submodules under
 * `./elicitation-service/`. Preserves the four core invariants:
 *
 * 1. **A question is typed.** Answers validate against the declared spec before any write.
 * 2. **A question belongs to work.** {@link ensureElicitationTask} finds or creates the linked task.
 * 3. **A question ends.** {@link sweepElicitations} settles expired questions per timeout policy.
 * 4. **A question knows whether it is live.** Presence is recorded by the surface and read at raise time.
 */
export {
  ATHENA_PRESENCE_WINDOW_MS,
  elicitationPermalink,
  elicitationTaskHref,
  type AnswerElicitationInput,
  type AnswerElicitationResult,
  type ElicitationAnswerSource,
  type ElicitationRow,
  type ElicitationSweepResult,
  type ElicitationTaskHome,
  type ElicitationWithTask,
  type RaiseElicitationInput,
  type RaiseElicitationResult,
} from './elicitation-service/types';

export { readAthenaPresence, recordAthenaPresence } from './elicitation-service/presence';
export { ensureElicitationTask } from './elicitation-service/task-home';
export { elicitationRequestFromToolInput } from './elicitation-service/tool-input';
export { materializeElicitations, raiseElicitation } from './elicitation-service/raise';
export {
  answerElicitation,
  cancelElicitation,
  describeElicitationAnswer,
} from './elicitation-service/answer';
export { parkedElicitationNote, sweepElicitations } from './elicitation-service/sweep';
export {
  elicitationsForSessions,
  listElicitationsFor,
  loadElicitation,
  pendingElicitationsFor,
  toElicitationOut,
} from './elicitation-service/queries';
