import { describe, expect, it } from 'vitest';

import { TaskActivityChange, TaskActivityValueRef } from '../src/contracts/activity';

describe('Task activity change values', () => {
  it('carries the entity an owner change names on both sides', () => {
    const change = TaskActivityChange.parse({
      field: 'assigneeId',
      label: 'Owner',
      from: 'Ada',
      to: 'Grace',
      fromRef: { kind: 'actor', id: 'actor_ada' },
      toRef: { kind: 'actor', id: 'actor_grace' },
    });
    expect(change.fromRef).toEqual({ kind: 'actor', id: 'actor_ada' });
    expect(change.toRef).toEqual({ kind: 'actor', id: 'actor_grace' });
  });

  it('still reads entries recorded before refs existed', () => {
    const change = TaskActivityChange.parse({
      field: 'state',
      label: 'Status',
      from: 'Todo',
      to: null,
    });
    expect(change.fromRef).toBeUndefined();
    expect(change.toRef).toBeUndefined();
  });

  it('rejects a ref to a kind of entity a change cannot name', () => {
    expect(TaskActivityValueRef.safeParse({ kind: 'invoice', id: 'x' }).success).toBe(false);
  });
});
