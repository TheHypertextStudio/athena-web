import { GRAPH, id } from '@docket/work-graph/testing';
import { describe, expect, it } from 'vitest';

import {
  paramsForScope,
  scopeFromParams,
  scopeName,
  scopeValue,
} from '@/components/work-graph/work-graph-scope';

describe('the scope in a link', () => {
  it('reads one scope, and ignores an id that is not valid', () => {
    const read = (values: Record<string, string>) =>
      scopeFromParams((name) => values[name] ?? null);

    expect(read({ projectId: id('P', 1) })).toEqual({ kind: 'project', id: id('P', 1) });
    expect(read({ programId: id('G', 1) })?.kind).toBe('program');
    expect(read({ initiativeId: 'nonsense' })).toBeUndefined();
  });

  it('replaces every other scope when one is chosen', () => {
    expect(paramsForScope(`initiative:${id('N', 1)}`)).toEqual({
      initiativeId: id('N', 1),
      programId: null,
      projectId: null,
      rootTaskId: null,
    });
    expect(Object.values(paramsForScope('')).every((value) => value === null)).toBe(true);
  });

  it('is named after what it covers', () => {
    const scope = scopeFromParams((name) => (name === 'projectId' ? id('P', 2) : null));

    expect(scopeName(GRAPH, scope)).toBe('Website');
    expect(scopeValue(scope)).toBe(`project:${id('P', 2)}`);
    expect(scopeName(GRAPH, undefined)).toBeNull();
    expect(scopeValue(undefined)).toBe('');
  });
});
