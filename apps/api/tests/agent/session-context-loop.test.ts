/** Context a person adds while Athena is working reaches her next turn. */
import { MockAgentTurnRuntime, type AgentTurnRuntime, type TurnEvent } from '@docket/athena/turn';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { seedContextWorld } from '../support/session-context-fixtures';

it('reads context added during a turn on the turn after it', async () => {
  const { driveSession } = await import('../../src/agent/loop');
  const { addContextContent } = await import('../../src/services/session-context/items');
  const at = await seedContextWorld();
  await at.schema.db
    .update(at.schema.agentSession)
    .set({ status: 'pending' })
    .where(eq(at.schema.agentSession.id, at.athena.id));
  await at.schema.db.insert(at.schema.sessionActivity).values({
    sessionId: at.athena.id,
    organizationId: null,
    type: 'response',
    body: { text: 'Find a venue.' },
  });
  const scripted = new MockAgentTurnRuntime({
    script: [
      {
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_read', name: 'workspaces', input: {} }],
        },
        stopReason: 'tool_use',
      },
      {
        message: { role: 'assistant', content: [{ type: 'text', text: 'Finished.' }] },
        stopReason: 'end_turn',
      },
    ],
  });
  const systems: string[] = [];
  const turnRuntime: AgentTurnRuntime = {
    async *streamTurn(...args): AsyncIterable<TurnEvent> {
      systems.push(args[0].system);
      if (systems.length === 1) {
        await addContextContent({ kind: 'user', userId: at.ownerId }, at.athena, {
          kind: 'text',
          text: 'Nothing on a Friday',
        });
      }
      yield* scripted.streamTurn(...args);
    },
  };

  await driveSession(at.orgId, at.athena.id, { turnRuntime });

  expect(systems).toHaveLength(2);
  expect(systems[0]).not.toContain('Nothing on a Friday');
  expect(systems[1]).toContain('Nothing on a Friday');
});
