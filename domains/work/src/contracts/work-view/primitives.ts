/**
 * Shared branded primitives, filter operands, and schema atoms for work-view contracts.
 */
import { z } from 'zod';
import { ActorId } from '@docket/identity-access/ids';

import type { ViewTarget } from '../../view-contract';
import { DateString, TimestampString } from '../../view-date';

/** A Task status key that cannot be exchanged with another target's status key. */
export const TaskStatusKey = z.string().min(1).brand<'TaskStatusKey'>();
/** A validated Task status key. */
export type TaskStatusKey = z.infer<typeof TaskStatusKey>;

/** A Project status key that cannot be exchanged with another target's status key. */
export const ProjectStatusKey = z.string().min(1).brand<'ProjectStatusKey'>();
/** A validated Project status key. */
export type ProjectStatusKey = z.infer<typeof ProjectStatusKey>;

/** A Program status key that cannot be exchanged with another target's status key. */
export const ProgramStatusKey = z.string().min(1).brand<'ProgramStatusKey'>();
/** A validated Program status key. */
export type ProgramStatusKey = z.infer<typeof ProgramStatusKey>;

/** An Initiative status key that cannot be exchanged with another target's status key. */
export const InitiativeStatusKey = z.string().min(1).brand<'InitiativeStatusKey'>();
/** A validated Initiative status key. */
export type InitiativeStatusKey = z.infer<typeof InitiativeStatusKey>;

/** A literal actor operand for filters that may also refer to the current viewer. */
export const LiteralActorOperand = z
  .object({ kind: z.literal('actor'), actorId: ActorId })
  .strict();
/** A symbolic actor operand resolved against the authenticated request. */
export const CurrentActorOperand = z.object({ kind: z.literal('current-actor') }).strict();
/** An actor filter operand that remains symbolic until query execution. */
export const ActorOperand = z.discriminatedUnion('kind', [
  LiteralActorOperand,
  CurrentActorOperand,
]);
/** A validated actor filter operand. */
export type ActorOperand = z.infer<typeof ActorOperand>;

/** An absolute calendar-day operand. */
export const AbsoluteDateOperand = z
  .object({ kind: z.literal('absolute'), value: z.iso.date() })
  .strict();

/** A relative calendar range resolved in the viewer's timezone by the server. */
export const RelativeDateOperand = z
  .object({
    kind: z.literal('relative'),
    anchor: z.enum(['today', 'now']),
    unit: z.enum(['day', 'week', 'month', 'quarter', 'year']),
    offset: z.number().int(),
  })
  .strict();

/** A named relative calendar range resolved in the viewer's timezone by the server. */
export const PresetDateOperand = z
  .object({
    kind: z.literal('preset'),
    value: z.enum([
      'today',
      'yesterday',
      'tomorrow',
      'this-week',
      'next-week',
      'last-week',
      'this-month',
      'next-month',
      'last-month',
    ]),
  })
  .strict();

/** A date filter operand that does not depend on the server's current clock until execution. */
export const DateOperand = z.discriminatedUnion('kind', [
  AbsoluteDateOperand,
  RelativeDateOperand,
  PresetDateOperand,
]);
/** A validated date filter operand. */
export type DateOperand = z.infer<typeof DateOperand>;

/** A timestamp filter operand with the same symbolic date ranges as calendar fields. */
export const TimestampOperand = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('absolute'), value: TimestampString }).strict(),
  RelativeDateOperand,
  PresetDateOperand,
]);

/** A validated fractional rank used for shared manual ordering. */
export const FractionalRank = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*$/)
  .brand<'FractionalRank'>();
/** A validated fractional rank. */
export type FractionalRank = z.infer<typeof FractionalRank>;

declare const viewCursorTarget: unique symbol;

/** An opaque keyset cursor validated before target-specific decoding. */
export const ViewCursorValue = z.string().brand<'ViewCursor'>();
/** An opaque cursor tied to one target by the type system. */
export type ViewCursor<E extends ViewTarget> = z.infer<typeof ViewCursorValue> & {
  readonly [viewCursorTarget]: E;
};

declare const canonicalViewTarget: unique symbol;

/** A stable fingerprint of a canonical executable view query. */
export const CanonicalViewQuery = z
  .string()
  .regex(/^sha256:[0-9a-f]{16,64}$/)
  .brand<'CanonicalViewQuery'>();
/** A canonical query fingerprint tied to one target by the type system. */
export type CanonicalViewQuery<E extends ViewTarget> = z.infer<typeof CanonicalViewQuery> & {
  readonly [canonicalViewTarget]: E;
};

/** A stable key for one built-in or saved view instance. */
export const ViewInstanceKey = z
  .string()
  .regex(
    /^(?:builtin:(?:task|project|program|initiative):[0-9A-HJKMNP-TV-Z]{26}|saved:[0-9A-HJKMNP-TV-Z]{26})$/,
  )
  .brand<'ViewInstanceKey'>();
/** A validated view-instance key. */
export type ViewInstanceKey = z.infer<typeof ViewInstanceKey>;

/** Shared nullable actor schema reused across work-view contracts and row projections. */
export const nullableActor = ActorId.nullable();
/** Shared nullable calendar-date schema reused across work-view contracts and row projections. */
export const nullableDate = DateString.nullable();
/** Shared nullable timestamp schema reused across work-view contracts and row projections. */
export const nullableTimestamp = TimestampString.nullable();
/** Shared non-negative integer count schema reused across work-view contracts and envelopes. */
export const count = z.number().int().nonnegative();
/** Shared [0, 1] progress ratio schema reused across work-view contracts and row projections. */
export const ratio = z.number().min(0).max(1);

/**
 * Narrow a non-empty string array into the tuple type required by `z.enum`.
 *
 * @param values - Candidate enum literals collected from a view contract.
 * @param label - Descriptive field-group label used in the empty-array guard error.
 */
export function enumValues(values: readonly string[], label: string): [string, ...string[]] {
  if (values.length === 0) throw new TypeError(`${label} requires at least one value.`);
  return values as [string, ...string[]];
}
