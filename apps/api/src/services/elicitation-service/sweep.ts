/**
 * `@docket/api` — deadline expiration sweep for pending elicitations.
 *
 * @remarks
 * Settles expired questions according to their declared `timeoutPolicy`: `derivable` questions
 * auto-resolve with Athena's stated reasoning, while `ambiguous` and `destructive` questions park
 * without mutating work.
 */
import { agentElicitation, db, sessionActivity } from '@docket/db';
import { and, asc, eq, lte } from 'drizzle-orm';

import { emitElicitationEvent } from '../../routes/event-emit';
import { answerElicitation } from './answer';
import { elicitationPermalink, type ElicitationRow, type ElicitationSweepResult } from './types';

/**
 * Return the application-owned transcript sentence left when a question is parked.
 *
 * @param policy - Whether parking was due to ambiguity or a destructive action.
 * @returns Human-facing explanation recorded in the session transcript.
 */
export function parkedElicitationNote(policy: 'ambiguous' | 'destructive'): string {
  return policy === 'destructive'
    ? 'This needs your decision — it cannot be undone, so I am not choosing for you. The work is on hold until you answer.'
    : 'Either answer is defensible here, so I am not choosing for you. The work is on hold until you answer.';
}

/** Park one question: say so in the transcript, mutate nothing else. */
async function parkElicitation(row: ElicitationRow, now: Date): Promise<void> {
  const policy = row.timeoutPolicy === 'destructive' ? 'destructive' : 'ambiguous';
  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(agentElicitation)
      .set({ status: 'parked', resolver: 'timeout', settledAt: now })
      .where(and(eq(agentElicitation.id, row.id), eq(agentElicitation.status, 'pending')))
      .returning({ id: agentElicitation.id });
    if (!updated) return;
    await tx.insert(sessionActivity).values({
      sessionId: row.sessionId,
      organizationId: null,
      type: 'response',
      body: {
        text: parkedElicitationNote(policy),
        author: 'athena',
        elicitationId: row.id,
        elicitationParked: true,
      },
    });
  });

  if (row.organizationId) {
    await emitElicitationEvent({
      organizationId: row.organizationId,
      kind: 'elicitation_expired',
      sessionId: row.sessionId,
      elicitationId: row.id,
      askedUserId: row.askedUserId,
      occurredAt: now,
      question: row.question,
      autoResolvedValue: null,
      permalink: elicitationPermalink(row.id),
    });
  }
}

/**
 * Settle every question whose deadline has passed.
 *
 * @remarks
 * The two branches are the whole point:
 *
 * - `derivable` — the raiser declared a defensible default *and its reasoning*, so Athena records
 *   it as her own decision (`resolver: 'athena'`, status `auto_resolved`), states the reasoning in
 *   the transcript, and the blocked session resumes.
 * - `ambiguous` / `destructive` — nobody may choose. The question is `parked`, the transcript says
 *   the work is waiting on the person, and **no mutation is attempted**: no answer is written, no
 *   tool result is delivered, so a session parked this way stays exactly where it was.
 *
 * @param now - The clock; injected so tests can fast-forward past a deadline.
 * @returns How many went each way.
 */
export async function sweepElicitations(now: Date = new Date()): Promise<ElicitationSweepResult> {
  const due = await db
    .select()
    .from(agentElicitation)
    .where(and(eq(agentElicitation.status, 'pending'), lte(agentElicitation.expiresAt, now)))
    .orderBy(asc(agentElicitation.expiresAt))
    .limit(200);

  let autoResolved = 0;
  let parked = 0;
  for (const row of due) {
    if (row.timeoutPolicy === 'derivable') {
      const result = await answerElicitation({
        elicitationId: row.id,
        value: row.autoResolveValue,
        source: 'athena',
        reason: row.autoResolveReason,
        now,
      }).catch(() => null);
      if (result?.ok) {
        autoResolved += 1;
        continue;
      }
    }
    await parkElicitation(row, now);
    parked += 1;
  }
  return { autoResolved, parked };
}
