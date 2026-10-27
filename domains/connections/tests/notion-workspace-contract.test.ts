import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { NotionWorkspacePolicy, NotionWorkspaceSnapshot } from '../src/notion/workspace/contract';
import { workspacePolicy, workspaceSnapshot } from './notion-workspace-fixtures';

describe('Notion workspace discovery contracts', () => {
  it('exports response and request contracts for API documentation', () => {
    expect(() => z.toJSONSchema(NotionWorkspaceSnapshot, { io: 'output' })).not.toThrow();
    expect(() => z.toJSONSchema(NotionWorkspacePolicy, { io: 'input' })).not.toThrow();
  });
  it('round-trips an explicit review policy and opaque native layout metadata', () => {
    expect(NotionWorkspacePolicy.parse(workspacePolicy())).toEqual(workspacePolicy());
    expect(NotionWorkspaceSnapshot.parse(workspaceSnapshot())).toEqual(workspaceSnapshot());
  });

  it('rejects duplicate source selections and a primary outside the selected sources', () => {
    expect(
      NotionWorkspacePolicy.safeParse(
        workspacePolicy({
          selections: [
            {
              entityType: 'task',
              sourceIds: ['source_tasks', 'source_tasks'],
              primarySourceId: 'source_tasks',
            },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      NotionWorkspacePolicy.safeParse(
        workspacePolicy({
          selections: [
            { entityType: 'task', sourceIds: ['source_tasks'], primarySourceId: 'other' },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it('does not accept unsupported entity kinds or an activation flag', () => {
    expect(NotionWorkspacePolicy.safeParse({ ...workspacePolicy(), activate: true }).success).toBe(
      false,
    );
    expect(
      NotionWorkspacePolicy.safeParse(
        workspacePolicy({
          selections: [
            {
              entityType: 'credential' as 'task',
              sourceIds: ['source_tasks'],
              primarySourceId: 'source_tasks',
            },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it('retains partial scan state even when a request budget leaves no provider cursor', () => {
    const snapshot = workspaceSnapshot();
    snapshot.sources = snapshot.sources.map((source) => ({
      ...source,
      records: { state: 'partial', items: [], nextCursor: null },
    }));
    expect(NotionWorkspaceSnapshot.safeParse(snapshot).success).toBe(true);
    // A partial scan may stop at a request budget rather than a provider cursor. It must remain
    // partial; callers never infer a complete empty list from a null cursor.
    expect(NotionWorkspaceSnapshot.parse(snapshot).sources[0]?.records.state).toBe('partial');
  });
});
