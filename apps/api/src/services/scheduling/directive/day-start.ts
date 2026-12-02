/**
 * `@docket/api` — start-of-day handshake, morning proposals, and agenda acknowledgment.
 *
 * Reads morning walk-through proposals (`readDayStart`), records keep/defer decisions
 * (`decideMorningProposal`), and fires the one-time morning gate release (`acknowledgeAgenda`).
 * Depends only on `./context`.
 */
import type { Database, StoredMorningDecision } from '@docket/db';
import { dayDirective, genId } from '@docket/db';
import type {
  DayStartOut,
  DirectiveAgendaReadiness,
  MorningDecision,
} from '@docket/planning/scheduling-directive-contract';
import { addDays } from '@docket/planning/zoned-time';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError } from '../../../error';
import { dailyAcknowledgedAt } from '../daily-plan-compatibility';
import { dayStartGate } from '../day-loop';
import { toPlanItem } from '../directive-plan-item';
import { deferCalendarItemToDate, ensureDayDirective } from '../repository';
import type { DayContext, DirectiveReadOptions } from './context';

/** The outcome of answering one morning proposal. */
export type MorningDecisionResult =
  | { readonly status: 'recorded'; readonly deferredTo: string | null }
  | { readonly status: 'not_found' }
  | { readonly status: 'not_deferable' };

/** Input payload for {@link decideMorningProposal}. */
export interface DecideMorningProposalInput {
  readonly key: string;
  readonly decision: 'keep' | 'defer';
  readonly deferTo?: string | undefined;
  readonly now: Date;
}

/** The outcome of trying to acknowledge the morning agenda. */
export type AcknowledgeAgendaResult =
  | { readonly status: 'acknowledged'; readonly at: Date }
  | { readonly status: 'already'; readonly at: Date }
  | { readonly status: 'not_ready'; readonly readiness: DirectiveAgendaReadiness };

/** Narrow a stored decision string to the wire vocabulary; anything unknown reads as undecided. */
function asMorningDecision(value: string | undefined): MorningDecision {
  return value === 'kept' || value === 'deferred' ? value : 'proposed';
}

/**
 * Turn today's blocks into the morning's proposals, folding in whatever has been decided.
 *
 * @remarks
 * Derived from the live day rather than materialized at first read, deliberately: a block the
 * scheduler moved, a block someone finished early, and a block deferred out of today must all be
 * reflected the next time the walk-through is opened. Decisions are the only part persisted,
 * and they are keyed by calendar item id — so a decision about a block that has since left the
 * day simply stops appearing, rather than haunting the list.
 */
function buildMorningProposals(
  context: DayContext,
  stored: readonly StoredMorningDecision[],
): z.input<typeof DayStartOut>['proposals'] {
  const byKey = new Map(stored.map((d) => [d.key, d]));
  return context.blocks.map((block) => {
    const decided = byKey.get(block.calendarItemId);
    return {
      key: block.calendarItemId,
      calendarItemId: block.calendarItemId,
      taskId: block.taskId,
      organizationId: block.organizationId,
      title: block.title,
      shape: block.shape,
      startsAt: new Date(block.start).toISOString(),
      endsAt: new Date(block.end).toISOString(),
      decision: asMorningDecision(decided?.decision),
      deferredTo: decided?.deferredTo ?? null,
      // Docket only ever moves its own blocks. A hand-placed or externally-synced one is offered
      // for review but not for deferral — moving it would be Docket editing someone else's diary.
      deferable: block.schedulerOwned,
    };
  });
}

/**
 * The stored decisions with `key` removed and `decision` appended — as one SQL expression.
 *
 * @remarks
 * `WITH ORDINALITY` and the matching `ORDER BY` keep the surviving decisions in the order they
 * were made rather than whatever order the aggregate happens to see them in, so re-answering one
 * proposal does not shuffle the rest.
 */
function appendMorningDecision(key: string, decision: StoredMorningDecision): SQL {
  return sql`(
      select coalesce(jsonb_agg(kept.value order by kept.ordinality), '[]'::jsonb)
      from jsonb_array_elements(${dayDirective.morningDecisions}) with ordinality as kept(value, ordinality)
      where kept.value->>'key' is distinct from ${key}
    ) || ${JSON.stringify([decision])}::jsonb`;
}

/**
 * The start-of-day handshake.
 *
 * @param db - The database client.
 * @param context - The day.
 * @param options - Read options.
 * @returns whether the agenda is ready, the agenda itself, and the gate.
 */
export async function readDayStart(
  db: Database,
  context: DayContext,
  options: DirectiveReadOptions = {},
): Promise<z.input<typeof DayStartOut>> {
  const row = await ensureDayDirective(db, {
    hubId: context.hubId,
    date: context.date,
    timezone: context.timezone,
    directiveId: genId(),
  });
  const ready = context.readiness === 'ready';
  const proposals =
    ready && !context.acceptedAt ? buildMorningProposals(context, row.morningDecisions) : [];
  const acknowledgedAt = dailyAcknowledgedAt(context, row.agendaAcknowledgedAt);
  const outstanding = proposals.filter((p) => p.decision === 'proposed').length;
  return {
    date: context.date,
    timezone: context.timezone,
    readiness: context.readiness,
    ready,
    // An unready day returns no agenda at all rather than an empty one: an empty list would be
    // indistinguishable from a genuinely clear day, and a consumer would release its gate.
    agenda: ready ? context.blocks.map((b) => toPlanItem(b, options.appUrl ?? null)) : [],
    proposals,
    confirm: {
      // A confirm is only meaningful once every proposal has an answer — and a day with nothing
      // on it has nothing to answer, so it is confirmable immediately rather than never.
      available: ready && outstanding === 0,
      outstanding,
      confirmedAt: acknowledgedAt?.toISOString() ?? null,
    },
    acknowledgedAt: acknowledgedAt?.toISOString() ?? null,
    gate: dayStartGate({
      agendaReady: ready,
      acknowledgedAt,
    }),
  };
}

/**
 * Record the person's answer to one of the morning's proposals.
 *
 * @remarks
 * `defer` is a real move and not a label: the block leaves today for `deferTo`, written through
 * {@link deferCalendarItemToDate}, which refuses anything the scheduler did not place. That is
 * what makes the walk-through a review — a decision that costs the day nothing is theatre, and
 * the morning signal that follows it would mean nothing either.
 *
 * **The decision is appended in the database, never in application memory.** The obvious shape —
 * read the array, filter this key out, push the new answer, write the whole array back — loses a
 * decision whenever two clients answer at once, because the second write is computed from an
 * array that predates the first. A phone and a laptop, or simply two tabs, are enough. Both
 * people are told "recorded" and one answer is gone. So the filter-and-append is expressed as one
 * `UPDATE` whose new value is derived from the row's own current column: Postgres takes the row
 * lock, and under `READ COMMITTED` re-evaluates this expression against the *updated* row when it
 * has been waiting on a concurrent writer. Both decisions therefore survive, in either order, with
 * no version column, no retry loop, and no window between a read and a write for one to fall into.
 *
 * @param db - The database client.
 * @param context - The day.
 * @param input - Proposal key, keep/defer decision, optional target date, and timestamp.
 * @returns whether it was recorded, and where a deferred block went.
 */
export async function decideMorningProposal(
  db: Database,
  context: DayContext,
  input: DecideMorningProposalInput,
): Promise<MorningDecisionResult> {
  if (context.acceptedAt)
    throw new ConflictError(
      'Preview changes through the daily-plan proposal before confirming them',
    );
  const block = context.blocks.find((b) => b.calendarItemId === input.key);
  if (block === undefined) return { status: 'not_found' };
  if (input.decision === 'defer' && !block.schedulerOwned) return { status: 'not_deferable' };

  let deferredTo: string | null = null;
  if (input.decision === 'defer') {
    const target = input.deferTo ?? addDays(context.date, 1);
    const moved = await deferCalendarItemToDate(db, {
      calendarItemId: block.calendarItemId,
      userId: context.userId,
      toDate: target,
      timezone: context.timezone,
    });
    // The row check above and this one can disagree only if the block stopped being the
    // scheduler's between them; reporting "not deferable" is the honest answer either way.
    if (moved === null) return { status: 'not_deferable' };
    deferredTo = target;
  }

  const row = await ensureDayDirective(db, {
    hubId: context.hubId,
    date: context.date,
    timezone: context.timezone,
    directiveId: genId(),
  });
  const decision: StoredMorningDecision = {
    key: input.key,
    decision: input.decision === 'keep' ? 'kept' : 'deferred',
    deferredTo,
    decidedAt: input.now.toISOString(),
  };
  await db
    .update(dayDirective)
    .set({ morningDecisions: appendMorningDecision(input.key, decision) })
    .where(eq(dayDirective.id, row.id));
  return { status: 'recorded', deferredTo };
}

/**
 * Fire the morning release signal — exactly once.
 *
 * @remarks
 * The write is conditional on `agenda_acknowledged_at IS NULL`, so a retried or duplicated call
 * cannot produce a second signal, and a client cannot manufacture one for a day whose agenda was
 * never generated.
 *
 * @param db - The database client.
 * @param context - The day.
 * @param now - The acknowledgement instant.
 * @returns whether the signal fired now, had already fired, or was refused.
 */
export async function acknowledgeAgenda(
  db: Database,
  context: DayContext,
  now: Date,
): Promise<AcknowledgeAgendaResult> {
  if (context.readiness !== 'ready') {
    return { status: 'not_ready', readiness: context.readiness };
  }
  const row = await ensureDayDirective(db, {
    hubId: context.hubId,
    date: context.date,
    timezone: context.timezone,
    directiveId: genId(),
  });
  if (context.acceptedAt)
    return { status: 'already', at: row.agendaAcknowledgedAt ?? context.acceptedAt };
  const updated = await db
    .update(dayDirective)
    .set({ agendaAcknowledgedAt: now })
    .where(and(eq(dayDirective.id, row.id), isNull(dayDirective.agendaAcknowledgedAt)))
    .returning({ at: dayDirective.agendaAcknowledgedAt });
  const at = updated[0]?.at;
  if (at) return { status: 'acknowledged', at };
  return { status: 'already', at: row.agendaAcknowledgedAt ?? now };
}
