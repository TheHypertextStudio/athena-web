/**
 * Session lifecycle, messaging, execution, and activity history routes for `/v1/me/athena/sessions`.
 */
import { db, sessionActivity, type SessionActivityBody as DbSessionActivityBody } from '@docket/db';
import {
  AthenaMessageBody,
  AthenaOverviewOut,
  AthenaSessionCreateBody,
  AthenaSessionDetailOut,
  AthenaSessionSummaryOut,
  SessionActivityOut,
  type AthenaInvocationContext,
} from '@docket/athena/agent-contract';
import { Hono } from 'hono';
import { z } from 'zod';

import {
  admitAthenaGeneration,
  asynchronousRunnerEnabled,
  queueWaitingAthenaWake,
  wakeWaitingAthenaGeneration,
} from '../../agent/async-runner';
import { assertHostedExecutionSurface } from '../../agent/execution-surface';
import { cancelLatticeDelegation } from '../../agent/lattice-delegations';
import { latticeDelegationDependencies } from '../../agent/lattice-delegation-runtime';
import { resumeSessionExecution } from '../../agent/loop';
import type { AppEnv } from '../../context';
import { accepted, created as createdResponse, ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam, zQuery } from '../../lib/validate';
import { assertProductCapability } from '../../product-capability';
import { pageOf } from '../../contracts/pagination';
import {
  resolveCanonicalConversation,
  type dispatchAthenaWork,
  type interruptAthenaWork,
} from '../agent-dispatch';
import { idParam, transitionLifecycle, type SessionRow } from '../agent-session-helpers';
import { runSession } from '../agent-session-runner';
import { toPersonalActivityOut } from '../me-athena-activity';
import { resolveAthenaWorkInvocation } from '../me-athena-context';
import { personalSessionMonitor } from '../session-monitor';

import { appendMessage, driveAfterMessage } from './chat-helpers';
import {
  overview,
  personalDetail,
  personalSummaryForSession,
  sessionActivityHistoryPage,
} from './queries';
import { activityHistoryQuery, loadOwnedSession, overviewQuery, requestOwner } from './shared';

/** Dispatch and cancellation hooks injected by the top-level personal Athena router. */
export interface SessionRouteDeps {
  readonly dispatchAthenaWork: typeof dispatchAthenaWork;
  readonly interruptAthenaWork: typeof interruptAthenaWork;
}

interface OpeningActivitiesInput {
  readonly sessionId: string;
  readonly prompt: string;
  readonly context: z.input<typeof AthenaInvocationContext> | null;
  readonly linkageNote: string | null;
}

interface CreateWorkInput {
  readonly owner: string;
  readonly body: z.infer<typeof AthenaSessionCreateBody>;
  readonly dispatch: typeof dispatchAthenaWork;
}

interface CancelSessionInput {
  readonly owner: string;
  readonly session: SessionRow;
  readonly interrupt: typeof interruptAthenaWork;
}

/** Persist the opening user message and optional Athena linkage note strictly after it. */
async function recordOpeningWorkActivities(input: OpeningActivitiesInput): Promise<void> {
  const [opening] = await db
    .insert(sessionActivity)
    .values({
      sessionId: input.sessionId,
      organizationId: null,
      type: 'response',
      body: {
        text: input.prompt,
        author: 'user',
        ...(input.context ? { context: input.context } : {}),
      } as DbSessionActivityBody,
    })
    .returning({ createdAt: sessionActivity.createdAt });
  // `dispatchAthenaWork` is never called with a `taskId` from this route (only its
  // "task-already-exists" early return can produce a null `linkageNote`), so every call
  // here goes through one of the branches that always constructs a real sentence —
  // `describeParentResolution` itself never returns empty. The `if` stays because
  // `linkageNote`'s type is `string | null`, not because this route can see the false side.
  /* v8 ignore next -- @preserve defensive: see remark above */
  if (input.linkageNote) {
    // Said out loud, always. Silently filing work nowhere is the failure this prevents.
    // Stamped strictly after the opening message: the session's objective is derived from
    // its FIRST visible row, and two rows written in the same millisecond would let the
    // note about where the work was filed masquerade as the work itself.
    await db.insert(sessionActivity).values({
      sessionId: input.sessionId,
      organizationId: null,
      type: 'response',
      body: { text: input.linkageNote, author: 'athena' },
      /* v8 ignore next -- @preserve defensive: insert always returns a row */
      ...(opening ? { createdAt: new Date(opening.createdAt.getTime() + 1) } : {}),
    });
  }
}

/** Dispatch new personal Athena work, record opening activities, and admit execution. */
async function createPersonalWorkSession(input: CreateWorkInput): Promise<{
  readonly sessionId: string;
  readonly mode: 'sync' | 'async';
  readonly detail: z.input<typeof AthenaSessionDetailOut>;
}> {
  const invocation = await resolveAthenaWorkInvocation(input.owner, input.body.context);
  if (invocation.context?.workspaceId) {
    await assertProductCapability(invocation.context.workspaceId, 'athena');
  }
  const conversation = await resolveCanonicalConversation(
    input.owner,
    invocation.context?.workspaceId ?? null,
    invocation.actorId,
  );
  // Every piece of tracked work goes through the one dispatcher: it creates the Docket task,
  // files it under an existing objective when one plausibly applies, and spawns the agent
  // beneath the caller's single conversation.
  const dispatched = await input.dispatch({
    ownerUserId: input.owner,
    prompt: input.body.prompt,
    organizationId: invocation.context?.workspaceId ?? null,
    initiatorActorId: invocation.actorId,
    parentSessionId: conversation.id,
  });
  const created = dispatched.session;
  await recordOpeningWorkActivities({
    sessionId: created.id,
    prompt: input.body.prompt,
    context: invocation.context,
    linkageNote: dispatched.linkageNote,
  });
  const admission = await admitAthenaGeneration(created, { runnableStatuses: ['pending'] });
  if (admission.mode === 'sync') {
    await runSession(invocation.context?.workspaceId ?? '', created.id);
  }
  return {
    sessionId: created.id,
    mode: admission.mode,
    detail: await personalDetail(input.owner, created.id),
  };
}

/** Cancel Lattice or hosted personal Athena work and interrupt spawned sessions. */
async function cancelPersonalSession(
  input: CancelSessionInput,
): Promise<z.input<typeof AthenaSessionSummaryOut>> {
  const { owner, session, interrupt } = input;
  if (session.executionSurface === 'lattice') {
    const didCancel = await cancelLatticeDelegation(
      owner,
      session.id,
      new Date(),
      latticeDelegationDependencies,
    );
    if (didCancel) {
      const { cancelSessionTreeArtifacts } = await import('../agent-dispatch');
      await cancelSessionTreeArtifacts([session.id]);
      const canceled = await loadOwnedSession(owner, session.id);
      return personalSummaryForSession(owner, canceled);
    }
  }
  assertHostedExecutionSurface(session);
  const shouldWake =
    asynchronousRunnerEnabled() &&
    (session.status === 'awaiting_input' || session.status === 'awaiting_approval');
  const updated = await transitionLifecycle(
    session,
    'cancel',
    shouldWake ? { queueWake: true } : {},
  );
  // Athena is the dispatcher for all tracked work, so stopping her has to reach the work she
  // dispatched. Cancelling only the row the user is looking at leaves spawned agents running.
  await interrupt(session.id, owner);
  if (shouldWake) {
    await wakeWaitingAthenaGeneration(session.id);
  }
  return personalSummaryForSession(owner, updated);
}

/** Core session read, messaging, execution, activity, pause, and resume routes. */
const sessionCoreRoutes = new Hono<AppEnv>()
  .get(
    '/sessions',
    apiDoc({
      tag: 'Athena',
      summary: 'List grouped personal Athena work',
      response: AthenaOverviewOut,
      description:
        'List caller-owned Athena sessions as independently paginated product lanes with exact all-history counts; lane-bound cursors cannot be reused across Needs you, Working, and Finished, and registered agents or other users never appear. Pass `workspaceId` to narrow the lanes and counts to work started in one workspace.',
    }),
    zQuery(overviewQuery),
    async (c) => ok(c, AthenaOverviewOut, await overview(requestOwner(c), c.req.valid('query'))),
  )
  .get(
    '/sessions/:id',
    apiDoc({
      tag: 'Athena',
      summary: 'Get personal Athena work',
      response: AthenaSessionDetailOut,
      description:
        'Return one caller-owned Athena session and a bounded newest application-visible work-log window ordered oldest-first. Follow activityNextCursor for older windows, then use the newest loaded activity id as Last-Event-ID for incremental SSE; ownership mismatches are hidden as not found.',
    }),
    zParam(idParam),
    zQuery(activityHistoryQuery),
    async (c) =>
      ok(
        c,
        AthenaSessionDetailOut,
        await personalDetail(requestOwner(c), c.req.valid('param').id, c.req.valid('query')),
      ),
  )
  .post(
    '/sessions/:id/messages',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Steer personal Athena work',
      response: AthenaSessionDetailOut,
      description:
        'Append an owner-authored steering message, resume eligible work through the durable transcript, and return the freshly settled private detail. Canceled work rejects with an application-owned conflict before activity or transcript mutation.',
    }),
    zParam(idParam),
    zJson(AthenaMessageBody),
    async (c) => {
      const owner = requestOwner(c);
      const session = await loadOwnedSession(owner, c.req.valid('param').id);
      assertHostedExecutionSurface(session);
      const current = await appendMessage(session, c.req.valid('json'), owner);
      const mode = await driveAfterMessage(current);
      const detail = await personalDetail(owner, session.id);
      return mode === 'async'
        ? accepted(c, AthenaSessionDetailOut, detail, personalSessionMonitor(session.id))
        : ok(c, AthenaSessionDetailOut, detail);
    },
  )
  .post(
    '/sessions/:id/run',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Run personal Athena work',
      response: AthenaSessionDetailOut,
      description:
        'Synchronously drive caller-owned pending or running Athena work through the current in-process runner and return its freshly settled detail.',
    }),
    zParam(idParam),
    zJson(z.object({})),
    async (c) => {
      const owner = requestOwner(c);
      const session = await loadOwnedSession(owner, c.req.valid('param').id);
      assertHostedExecutionSurface(session);
      const admission = await admitAthenaGeneration(session, {
        runnableStatuses: ['pending', 'running'],
      });
      if (admission.mode === 'sync') {
        await runSession(session.contextOrganizationId ?? '', session.id);
      }
      const detail = await personalDetail(owner, session.id);
      return admission.mode === 'async'
        ? accepted(c, AthenaSessionDetailOut, detail, personalSessionMonitor(session.id))
        : ok(c, AthenaSessionDetailOut, detail);
    },
  )
  .get(
    '/sessions/:id/activity',
    apiDoc({
      tag: 'Athena',
      summary: 'List personal Athena activity',
      response: pageOf(SessionActivityOut),
      description:
        'Return a bounded newest JSON work-log window for one caller-owned Athena session, ordered oldest-first within the page. Follow nextCursor backward for older windows, then pass the newest loaded activity id as Last-Event-ID to the sibling stream route for incremental live delivery.',
    }),
    zParam(idParam),
    zQuery(activityHistoryQuery),
    async (c) => {
      const owner = requestOwner(c);
      const id = c.req.valid('param').id;
      await loadOwnedSession(owner, id);
      const page = await sessionActivityHistoryPage(id, c.req.valid('query'));
      return ok(c, pageOf(SessionActivityOut), {
        items: page.activities.map(toPersonalActivityOut),
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      });
    },
  )
  .post(
    '/sessions/:id/pause',
    apiDoc({
      tag: 'Athena',
      summary: 'Pause personal Athena work',
      response: AthenaSessionSummaryOut,
      description:
        'Pause only caller-owned running Athena work into an awaiting-input state and return the updated private summary.',
    }),
    zParam(idParam),
    async (c) => {
      const owner = requestOwner(c);
      const updated = await transitionLifecycle(
        await loadOwnedSession(owner, c.req.valid('param').id),
        'pause',
      );
      return ok(c, AthenaSessionSummaryOut, await personalSummaryForSession(owner, updated));
    },
  )
  .post(
    '/sessions/:id/resume',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Resume personal Athena work',
      response: AthenaSessionSummaryOut,
      description:
        'Resume only caller-owned Athena work that is awaiting input and return its updated private product summary.',
    }),
    zParam(idParam),
    async (c) => {
      const owner = requestOwner(c);
      const session = await loadOwnedSession(owner, c.req.valid('param').id);
      assertHostedExecutionSurface(session);
      if (asynchronousRunnerEnabled()) {
        await queueWaitingAthenaWake(session.id);
        await wakeWaitingAthenaGeneration(session.id);
        const current = await loadOwnedSession(owner, session.id);
        return accepted(
          c,
          AthenaSessionSummaryOut,
          await personalSummaryForSession(owner, current),
          personalSessionMonitor(session.id),
        );
      }
      const updated = await resumeSessionExecution(session.contextOrganizationId ?? '', session.id);
      return ok(c, AthenaSessionSummaryOut, await personalSummaryForSession(owner, updated));
    },
  );

/** Build the work creation and cancellation routes wired with dispatcher hooks. */
function createSessionDispatchRoutes(deps: SessionRouteDeps) {
  return new Hono<AppEnv>()
    .post(
      '/sessions',
      apiDoc({
        status: [201, 202],
        tag: 'Athena',
        summary: 'Create personal Athena work',
        response: AthenaSessionDetailOut,
        description:
          "Validate optional workspace/source invocation context, default context-free work to the caller's Personal workspace, create caller-owned episodic work, and settle it through the existing runner.",
      }),
      zJson(AthenaSessionCreateBody),
      async (c) => {
        const result = await createPersonalWorkSession({
          owner: requestOwner(c),
          body: c.req.valid('json'),
          dispatch: deps.dispatchAthenaWork,
        });
        return result.mode === 'async'
          ? accepted(
              c,
              AthenaSessionDetailOut,
              result.detail,
              personalSessionMonitor(result.sessionId),
            )
          : createdResponse(
              c,
              AthenaSessionDetailOut,
              result.detail,
              personalSessionMonitor(result.sessionId),
            );
      },
    )
    .post(
      '/sessions/:id/cancel',
      apiDoc({
        tag: 'Athena',
        summary: 'Cancel personal Athena work',
        response: AthenaSessionSummaryOut,
        description:
          'Interrupt caller-owned Athena work and everything it dispatched: every spawned agent beneath it is stopped, its live run generation canceled, and the interrupt watermark stamped so nothing keeps running or writing afterwards.',
      }),
      zParam(idParam),
      async (c) => {
        const owner = requestOwner(c);
        const session = await loadOwnedSession(owner, c.req.valid('param').id);
        return ok(
          c,
          AthenaSessionSummaryOut,
          await cancelPersonalSession({
            owner,
            session,
            interrupt: deps.interruptAthenaWork,
          }),
        );
      },
    );
}

/** Build the `/sessions` work and lifecycle sub-router for `/v1/me/athena`. */
export function createSessionRoutes(deps: SessionRouteDeps) {
  return new Hono<AppEnv>()
    .route('/', sessionCoreRoutes)
    .route('/', createSessionDispatchRoutes(deps));
}
