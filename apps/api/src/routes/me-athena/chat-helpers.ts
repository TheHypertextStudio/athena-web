/**
 * Conversation rotation, message persistence, and turn-driving helpers for personal Athena chats.
 */
import {
  agentSession,
  db,
  sessionActivity,
  type SessionActivityBody as DbSessionActivityBody,
} from '@docket/db';
import type { AthenaFreshChatBody, AthenaMessageBody } from '@docket/athena/agent-contract';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';

import {
  admitAthenaGeneration,
  asynchronousRunnerEnabled,
  persistWaitingAthenaWake,
  wakeWaitingAthenaGeneration,
} from '../../agent/async-runner';
import { assertHostedExecutionSurface } from '../../agent/execution-surface';
import { driveSessionAfterMessage } from '../../agent/loop';
import { loadTranscript, saveTranscript } from '../../agent/transcript';
import { ConflictError, NotFoundError } from '../../error';
import { resolveCanonicalConversation, rotateCanonicalConversation } from '../agent-dispatch';
import type { SessionRow } from '../agent-session-helpers';
import { resolveAthenaInvocation } from '../me-athena-context';

/**
 * Close the caller's conversation and open its successor, atomically.
 *
 * @remarks
 * Kept as a route because clients call it, but it can no longer produce a second *concurrent*
 * conversation: {@link rotateCanonicalConversation} closes the predecessor in the same
 * transaction that opens the successor. History is preserved and stays readable.
 */
export async function createChat(
  ownerUserId: string,
  context?: z.input<typeof AthenaFreshChatBody>['context'],
): Promise<SessionRow> {
  const invocation = await resolveAthenaInvocation(ownerUserId, context);
  return rotateCanonicalConversation(
    ownerUserId,
    invocation.context?.workspaceId ?? null,
    invocation.actorId,
  );
}

/**
 * The caller's one open Athena conversation.
 *
 * @remarks
 * Every door — the standalone page, the slide-over panel, a second browser tab, an MCP client —
 * calls this and gets the same id. Convergence (not just "newest wins") lives in
 * {@link resolveCanonicalConversation}, so a stray extra open row is closed rather than tolerated.
 */
export async function currentChat(ownerUserId: string): Promise<SessionRow> {
  return resolveCanonicalConversation(ownerUserId);
}

/** Append a human message to activity and the durable provider transcript. */
export async function appendMessage(
  session: SessionRow,
  body: z.input<typeof AthenaMessageBody>,
  ownerUserId: string,
): Promise<SessionRow> {
  const invocation = await resolveAthenaInvocation(ownerUserId, body.context);
  const context = invocation.context;
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(agentSession)
      .where(eq(agentSession.id, session.id))
      .for('update');
    // `session` was already loaded (and ownership-checked) by the caller a moment ago; nothing
    // in this API can change a session's owner or executor kind, and there is no delete route
    // for one, so this re-check can only fail under a genuine concurrent mutation this test
    // suite has no way to fault-inject. Kept as the transaction's own guarantee, not because
    // today's call graph can reach it.
    /* v8 ignore next -- @preserve defensive: see remark above */
    if (locked?.ownerUserId !== ownerUserId || locked.executorKind !== 'athena') {
      throw new NotFoundError('Session not found');
    }
    if (locked.status === 'canceled') {
      throw new ConflictError(
        'Canceled Athena work cannot accept new messages',
        'athena_work_ended',
      );
    }
    let current = locked;
    if (context?.workspaceId && context.workspaceId !== locked.contextOrganizationId) {
      const [focused] = await tx
        .update(agentSession)
        .set({ contextOrganizationId: context.workspaceId, initiatorId: invocation.actorId })
        .where(eq(agentSession.id, session.id))
        .returning();
      /* v8 ignore next -- @preserve defensive: update always returns the just-locked row */
      if (!focused) throw new Error('session focus update returned no row');
      current = focused;
    }
    await tx.insert(sessionActivity).values({
      sessionId: session.id,
      organizationId: null,
      type: 'response',
      // Drizzle's generic `.values()` inference doesn't structurally match this object literal
      // to the column's `$type<SessionActivityBody>()` on its own; the cast asserts the same
      // shape the type declares.
      body: {
        text: body.body,
        author: 'user',
        ...(context ? { context } : {}),
      } as DbSessionActivityBody,
    });
    const messages = await loadTranscript(tx, session.id);
    await saveTranscript(
      tx,
      session.id,
      null,
      [...messages, { role: 'user', content: [{ type: 'text', text: body.body }] }],
      ownerUserId,
    );
    if (asynchronousRunnerEnabled() && current.status === 'awaiting_input') {
      await persistWaitingAthenaWake(tx, current.id);
    }
    return current;
  });
}

/** Reopen eligible work after a steering message through the configured execution path. */
export async function driveAfterMessage(session: SessionRow): Promise<'sync' | 'async' | 'parked'> {
  assertHostedExecutionSurface(session);
  if (session.status === 'awaiting_approval' || session.status === 'canceled') return 'parked';
  if (asynchronousRunnerEnabled()) {
    if (session.status === 'awaiting_input') {
      await wakeWaitingAthenaGeneration(session.id);
    } else {
      await admitAthenaGeneration(session, {
        runnableStatuses: ['pending', 'running', 'completed', 'failed'],
        clearEndedAt: true,
      });
    }
    return 'async';
  }
  await driveSessionAfterMessage(session.contextOrganizationId ?? '', session.id);
  return 'sync';
}
