import { describe, expect, it } from 'vitest';

import { UNSET, workGraphCatalog } from '../src/catalog';
import { GRAPH } from './fixture';

describe('filtering by label', () => {
  const names = { people: [], teams: [], labels: [{ id: 'one', name: 'Design', color: 'blue' }] };
  const field = workGraphCatalog(GRAPH, names, false).find((item) => item.key === 'label');
  const [first] = GRAPH.tasks;

  it('matches every label a Task has', () => {
    const task = first && { ...first, labelIds: ['one', 'two'] as typeof first.labelIds };
    expect(field?.values?.({ task: task ?? null, project: null })).toEqual(['one', 'two']);
    expect(field?.options?.map((option) => option.value)).toEqual([UNSET, 'one']);
  });

  it('counts a Task with none as having no label', () => {
    const task = first && { ...first, labelIds: [] };
    expect(field?.values?.({ task: task ?? null, project: null })).toEqual([UNSET]);
  });
});
