/**
 * Server-Sent Events streaming routes for personal Athena activity and spawned agent updates.
 */
import { agentSession, db, type sessionActivity } from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';

import type { AppEnv } from '../../context';
import { declareStreaming } from '../../lib/sse-headers';
import { zParam } from '../../lib/validate';
import { apiDoc } from '../../lib/openapi-route';
import { subscribeAgentUpdates, type AgentUpdate } from '../agent-bus';
import { idParam, type SessionRow } from '../agent-session-helpers';
import { toPersonalActivityOut } from '../me-athena-activity';
import {
  personalAgentUpdatesStreamOperation,
  personalAthenaActivityStreamOperation,
  rejectNonResumableCursor,
  unknownStreamCursor,
} from '../stream-contracts';

import { activityCursor, sessionActivitiesAfter, sessionActivityHistoryPage } from './queries';
import {
  DEFAULT_ACTIVITY_QUERY,
  STREAM_HEARTBEAT_MS,
  STREAM_POLL_MS,
  loadOwnedSession,
  requestOwner,
  type ActivityCursor,
} from './shared';

type SseStream = Parameters<Parameters<typeof streamSSE>[1]>[0];
type ActivityRow = typeof sessionActivity.$inferSelect;

/** Emit a batch of activity rows as SSE events and return the latest cursor. */
async function writeActivityBatch(
  stream: SseStream,
  activities: readonly ActivityRow[],
  initialCursor: ActivityCursor | null,
): Promise<ActivityCursor | null> {
  let cursor = initialCursor;
  for (const activity of activities) {
    await stream.writeSSE({
      id: activity.id,
      event: activity.type,
      data: JSON.stringify(toPersonalActivityOut(activity)),
    });
    cursor = { createdAt: activity.createdAt, id: activity.id };
  }
  return cursor;
}

/** Flush queued agent bus updates over SSE. */
async function flushQueuedAgentUpdates(stream: SseStream, queued: AgentUpdate[]): Promise<void> {
  while (queued.length > 0) {
    const update = queued.shift();
    /* v8 ignore next -- @preserve defensive: length was just checked */
    if (!update) break;
    await stream.writeSSE({
      event: update.kind,
      data: JSON.stringify({
        sequence: update.sequence,
        sessionId: update.sessionId,
        parentSessionId: update.parentSessionId,
        taskId: update.taskId,
        agentName: update.agentName,
        milestone: update.milestone,
        progress: update.progress,
        reasonCode: update.reasonCode,
        at: update.at.toISOString(),
      }),
    });
  }
}

/** Stream replay plus a DB-polled live tail until terminal state. */
async function streamOwnedActivity(c: Context<AppEnv>, session: SessionRow) {
  const lastEventId = c.req.header('last-event-id');
  const resumedCursor = lastEventId ? await activityCursor(session.id, lastEventId) : null;
  if (lastEventId && !resumedCursor) throw unknownStreamCursor();
  const terminal = new Set(['completed', 'failed', 'canceled']);
  return declareStreaming(
    c,
    streamSSE(c, async (stream) => {
      const initial = resumedCursor
        ? await sessionActivitiesAfter(session.id, resumedCursor)
        : (await sessionActivityHistoryPage(session.id, DEFAULT_ACTIVITY_QUERY)).activities;
      let cursor = await writeActivityBatch(stream, initial, resumedCursor);
      if (terminal.has(session.status)) return;
      let lastHeartbeat = Date.now();
      for (;;) {
        if (stream.aborted) return;
        const fresh = await sessionActivitiesAfter(session.id, cursor);
        cursor = await writeActivityBatch(stream, fresh, cursor);
        const [state] = await db
          .select({ status: agentSession.status })
          .from(agentSession)
          .where(eq(agentSession.id, session.id))
          .limit(1);
        if (!state || terminal.has(state.status)) return;
        if (Date.now() - lastHeartbeat >= STREAM_HEARTBEAT_MS) {
          await stream.write(': heartbeat\n\n');
          lastHeartbeat = Date.now();
        }
        await stream.sleep(STREAM_POLL_MS);
      }
    }),
  );
}

/** SSE streaming sub-router for personal agent updates and session activity. */
export const streamRoutes = new Hono<AppEnv>()
  .get('/agents/stream', apiDoc(personalAgentUpdatesStreamOperation), async (c) => {
    const owner = requestOwner(c);
    rejectNonResumableCursor(c.req.header('last-event-id'));
    return declareStreaming(
      c,
      streamSSE(c, async (stream) => {
        const queued: AgentUpdate[] = [];
        const detach = subscribeAgentUpdates({ ownerUserId: owner }, (update) =>
          queued.push(update),
        );
        try {
          let lastHeartbeat = Date.now();
          for (;;) {
            if (stream.aborted) return;
            await flushQueuedAgentUpdates(stream, queued);
            if (Date.now() - lastHeartbeat >= STREAM_HEARTBEAT_MS) {
              await stream.write(': heartbeat\n\n');
              lastHeartbeat = Date.now();
            }
            await stream.sleep(STREAM_POLL_MS);
          }
        } finally {
          detach();
        }
      }),
    );
  })
  .get(
    '/sessions/:id/stream',
    apiDoc(personalAthenaActivityStreamOperation),
    zParam(idParam),
    async (c) =>
      streamOwnedActivity(c, await loadOwnedSession(requestOwner(c), c.req.valid('param').id)),
  );
