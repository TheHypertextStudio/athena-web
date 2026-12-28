/**
 * `@docket/api` — `day_loop`: morning walk-through, check-ins, reorganize, and end-of-day review.
 *
 * @remarks
 * Action-discriminated to stay compact inside the local-model toolbox. Registered at `work:read`;
 * mutating actions enforce `work:write`. Reuses `services/scheduling/directive-service.ts` directly.
 */
import { db } from '@docket/db';
import {
  ConfirmTomorrowInput,
  DayCheckInRespondInput,
  MorningDecisionInput,
  ReviewAnswerInput,
  ReviewDispositionInput,
} from '@docket/planning/scheduling-directive-contract';
import { localDateString } from '@docket/planning/zoned-time';
import { z } from 'zod';

import { NotFoundError, ValidationError } from '../error';
import {
  acknowledgeAgenda,
  answerReviewPrompt,
  confirmTomorrow,
  decideMorningProposal,
  disposeReviewItem,
  ensureCheckIns,
  loadDayContext,
  readCheckIns,
  readDayReview,
  readDayStart,
  reorganizeRemainingDay,
  respondToCheckIn,
} from '../services/scheduling/directive-service';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { callerHub } from './plan-tools';
import { jsonResult, runTool } from './result';
import { requireScope } from './scope';

const DayLoopAction = z.enum([
  'day_start_read',
  'day_start_decide',
  'day_start_acknowledge',
  'check_ins_read',
  'check_in_respond',
  'reorganize',
  'review_read',
  'review_disposition',
  'review_answer',
  'review_confirm_tomorrow',
]);

const DayLoopInputShape = {
  action: DayLoopAction,
  date: z.iso.date().optional(),
  key: z.string().min(1).optional(),
  decision: z.enum(['keep', 'defer']).optional(),
  deferTo: z.iso.date().optional(),
  checkInId: z.string().min(1).optional(),
  response: z.string().min(1).optional(),
  note: z.string().max(1000).optional(),
  disposition: z.string().min(1).optional(),
  rescheduledTo: z.iso.date().optional(),
  reason: z.string().max(1000).optional(),
  answer: z.string().optional(),
  acceptedKeys: z.array(z.string()).optional(),
};

type DayLoopInput = z.infer<z.ZodObject<typeof DayLoopInputShape>>;

interface DayScope {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
}

const READ_ACTIONS = new Set<DayLoopInput['action']>([
  'day_start_read',
  'check_ins_read',
  'review_read',
]);

async function resolveScope(ctx: McpContext, explicitDate: string | undefined): Promise<DayScope> {
  const { hubId, userId } = await callerHub(ctx);
  const preferences = await loadSchedulingPreferences(db, hubId);
  return {
    hubId,
    userId,
    date: explicitDate ?? localDateString(new Date(), preferences.timezone),
  };
}

async function handleDayStart(scope: DayScope, input: DayLoopInput, now: Date): Promise<unknown> {
  const context = await loadDayContext(db, scope);
  if (input.action === 'day_start_read') return readDayStart(db, context, {});
  if (input.action === 'day_start_acknowledge') {
    const result = await acknowledgeAgenda(db, context, now);
    if (result.status === 'not_ready') {
      return { fired: false, acknowledgedAt: null, readiness: result.readiness };
    }
    return {
      fired: result.status === 'acknowledged',
      acknowledgedAt: result.at.toISOString(),
      readiness: 'ready',
    };
  }
  const body = MorningDecisionInput.parse({
    key: input.key,
    decision: input.decision,
    ...(input.deferTo !== undefined ? { deferTo: input.deferTo } : {}),
  });
  const result = await decideMorningProposal(db, context, {
    key: body.key,
    decision: body.decision,
    deferTo: body.deferTo,
    now,
  });
  if (result.status === 'not_found') throw new NotFoundError('Proposal not found');
  if (result.status === 'not_deferable') {
    throw new ValidationError([
      { path: ['key'], message: 'Docket can only move blocks it placed itself.' },
    ]);
  }
  return readDayStart(db, await loadDayContext(db, scope), {});
}

async function handleCheckIn(scope: DayScope, input: DayLoopInput, now: Date): Promise<unknown> {
  if (input.action === 'check_ins_read') {
    const context = await loadDayContext(db, scope);
    await ensureCheckIns(db, context);
    return { items: await readCheckIns(db, context, now) };
  }
  if (!input.checkInId) {
    throw new ValidationError([{ path: ['checkInId'], message: 'checkInId is required.' }]);
  }
  const body = DayCheckInRespondInput.parse({
    response: input.response,
    ...(input.note !== undefined ? { note: input.note } : {}),
  });
  const answeredDate = await respondToCheckIn(db, {
    checkInId: input.checkInId,
    hubId: scope.hubId,
    response: body.response,
    note: body.note ?? null,
    now,
  });
  if (answeredDate === null) throw new NotFoundError('Check-in not found');
  return {
    items: await readCheckIns(db, await loadDayContext(db, { ...scope, date: answeredDate }), now),
  };
}

async function handleReview(scope: DayScope, input: DayLoopInput, now: Date): Promise<unknown> {
  const context = await loadDayContext(db, scope);
  if (input.action === 'review_read') return readDayReview(db, context);
  await readDayReview(db, context);
  if (input.action === 'review_disposition') {
    const body = ReviewDispositionInput.parse({
      key: input.key,
      disposition: input.disposition,
      ...(input.rescheduledTo !== undefined ? { rescheduledTo: input.rescheduledTo } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    });
    const updated = await disposeReviewItem(db, {
      hubId: scope.hubId,
      date: scope.date,
      key: body.key,
      disposition: body.disposition,
      rescheduledTo: body.rescheduledTo ?? null,
      reason: body.reason ?? null,
    });
    if (!updated) throw new NotFoundError('Review item not found');
    return readDayReview(db, context);
  }
  if (input.action === 'review_answer') {
    const body = ReviewAnswerInput.parse({ key: input.key, answer: input.answer });
    const updated = await answerReviewPrompt(db, {
      hubId: scope.hubId,
      date: scope.date,
      key: body.key,
      answer: body.answer,
    });
    if (!updated) throw new NotFoundError('Review not found');
    return readDayReview(db, context);
  }
  const body = ConfirmTomorrowInput.parse({ acceptedKeys: input.acceptedKeys ?? [] });
  const result = await confirmTomorrow(db, context, { acceptedKeys: body.acceptedKeys, now });
  if (result.status === 'blocked') {
    throw new ValidationError([
      {
        path: ['acceptedKeys'],
        message: `Finish these steps first: ${result.outstanding.join(', ')}`,
      },
    ]);
  }
  return readDayReview(db, context);
}

async function dispatchDayLoop(scope: DayScope, input: DayLoopInput, now: Date): Promise<unknown> {
  if (input.action.startsWith('day_start_')) return handleDayStart(scope, input, now);
  if (input.action.startsWith('check_in')) return handleCheckIn(scope, input, now);
  if (input.action === 'reorganize') {
    const outcome = await reorganizeRemainingDay(db, await loadDayContext(db, scope), now);
    return {
      date: outcome.date,
      reorganizedAt: outcome.reorganizedAt,
      movedBlocks: outcome.moves,
      displacedBlocks: outcome.displaced,
      driftMinutes: outcome.driftMinutes,
    };
  }
  return handleReview(scope, input, now);
}

/** Register `day_loop` on `server`. */
export function registerDayLoopTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'day_loop',
    {
      title: 'Run daily loop',
      description:
        'Start-of-day proposals, check-ins, remaining-day reorganize, and evening review.',
      inputSchema: DayLoopInputShape,
      outputSchema: z.record(z.string(), z.unknown()),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        requireScope(ctx.scopes, READ_ACTIONS.has(input.action) ? 'work:read' : 'work:write');
        const scope = await resolveScope(ctx, input.date);
        return jsonResult(await dispatchDayLoop(scope, input, new Date()));
      }),
  );
}
