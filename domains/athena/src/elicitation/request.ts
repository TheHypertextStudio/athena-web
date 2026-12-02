/**
 * `@docket/athena` — elicitation lifecycle enums, deadline constants, and request schema.
 *
 * Builds on `./grammar` to define the persisted lifecycle states, timeout policies, TTL bounds,
 * and {@link ElicitationRequestSchema} that agents invoke when raising a question.
 */
import { z } from 'zod';

import { type ElicitationSpec, ElicitationSpecSchema } from './grammar';

/** The lifecycle state of one elicitation. */
export const ElicitationStatus = z.enum([
  'pending',
  'answered',
  'auto_resolved',
  'parked',
  'canceled',
]);
/** An {@link ElicitationStatus} value. */
export type ElicitationStatus = z.infer<typeof ElicitationStatus>;

/** Every {@link ElicitationStatus} value, for iteration and DB CHECK generation. */
export const ELICITATION_STATUSES = ElicitationStatus.options;

/** Who (or what) settled an elicitation. */
export const ElicitationResolver = z.enum(['user', 'athena', 'timeout']);
/** An {@link ElicitationResolver} value. */
export type ElicitationResolver = z.infer<typeof ElicitationResolver>;

/** Every {@link ElicitationResolver} value, for iteration and DB CHECK generation. */
export const ELICITATION_RESOLVERS = ElicitationResolver.options;

/**
 * Whether a deadline may be answered by Athena instead of by the person.
 *
 * @remarks
 * The product rule is "choose an option itself *if it makes sense given the current context*",
 * which means the safe branch has to be nameable. `derivable` says the raising agent supplied a
 * defensible default and the reasoning for it. `ambiguous` says two answers are equally valid.
 * `destructive` says the action cannot be taken back. Only `derivable` auto-resolves; the other
 * two park the work and tell the person, which is why this is a required declaration rather than
 * an inferred property — an agent that forgets to think about it gets the safe behaviour.
 */
export const ElicitationTimeoutPolicy = z.enum(['derivable', 'ambiguous', 'destructive']);
/** An {@link ElicitationTimeoutPolicy} value. */
export type ElicitationTimeoutPolicy = z.infer<typeof ElicitationTimeoutPolicy>;

/** Every {@link ElicitationTimeoutPolicy} value, for iteration and DB CHECK generation. */
export const ELICITATION_TIMEOUT_POLICIES = ElicitationTimeoutPolicy.options;

/** The default window an elicitation waits before its timeout policy applies. */
export const ELICITATION_DEFAULT_TTL_MS = 30 * 60 * 1000;

/** The shortest window a caller may declare, so "live" still means answerable. */
export const ELICITATION_MIN_TTL_MS = 60 * 1000;

/** The longest window a caller may declare; nothing waits forever. */
export const ELICITATION_MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Everything one raised elicitation declares about itself. */
export interface ElicitationRequest {
  /** The question, in the agent's own words. */
  readonly question: string;
  /**
   * The concrete action this answer authorizes, as a sentence a person can audit.
   *
   * @remarks
   * Required, and deliberately separate from `question`. "Which channel?" tells you nothing about
   * what happens next; "Post the sprint update to the Acme project channel" does.
   */
  readonly actionSummary: string;
  /** The declared answer shape. */
  readonly spec: ElicitationSpec;
  /** What happens at the deadline; see {@link ElicitationTimeoutPolicy}. */
  readonly timeoutPolicy: ElicitationTimeoutPolicy;
  /**
   * The answer Athena will record if nobody replies, valid against `spec`.
   *
   * @remarks
   * Only consulted when `timeoutPolicy` is `derivable`. Present-but-invalid is treated as absent,
   * because a default that does not parse is not a default.
   */
  readonly autoResolveValue: unknown;
  /** Why that default is defensible, stated in the transcript when it is used. */
  readonly autoResolveReason: string | null;
  /** Whether waiting has a cost — drives push notification and the live/absent branch. */
  readonly timeSensitive: boolean;
}

/** Validator for {@link ElicitationRequest} as raised by an agent tool call. */
export const ElicitationRequestSchema = z
  .object({
    question: z.string().min(1).max(2000),
    actionSummary: z.string().min(1).max(2000),
    spec: ElicitationSpecSchema,
    timeoutPolicy: ElicitationTimeoutPolicy.default('ambiguous'),
    autoResolveValue: z.unknown().default(null),
    autoResolveReason: z.string().max(2000).nullable().default(null),
    timeSensitive: z.boolean().default(false),
  })
  .meta({
    id: 'ElicitationRequest',
    description: 'A typed request for the one value an agent needs to finish a piece of work.',
  });
