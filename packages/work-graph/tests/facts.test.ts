import { WorkGraphOut } from '@docket/work/work-graph-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { factBook, factRows, type TaskFact, taskFacts } from '../src/facts';
import { fitTask } from '../src/labels';
import { countWaiting } from '../src/model';

import { GRAPH, id, modelOf } from './fixture';

const NAMES = {
  people: [{ id: id('A', 1), name: 'Dana Reyes' }],
  teams: [],
  labels: [{ id: id('B', 1), name: 'Launch', color: 'green' }],
};

/** One Task with everything set on it, and what its facts read. */
function factsOf(facts: object, outside = false): readonly TaskFact[] {
  const [first, ...rest] = GRAPH.tasks;
  const graph = WorkGraphOut.parse({
    ...GRAPH,
    tasks: [{ ...first, ...facts }, ...rest],
    milestones: [
      { id: id('E', 1), name: 'Beta', projectId: id('P', 1), sort: 1, targetDate: null },
    ],
  });
  const [task] = graph.tasks;
  if (task === undefined) throw new Error('There is no Task');
  const waiting = countWaiting(graph);
  return taskFacts(task, factBook({ graph, names: NAMES, waiting, locale: 'en-US' }), outside);
}

const texts = (facts: object) => factsOf(facts).map((fact) => fact.text);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 8, 9), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('what is known about a Task', () => {
  it('says everything that is set, most useful first', () => {
    const facts = factsOf({
      dueDate: '2027-01-20',
      priority: 'high',
      assigneeId: id('A', 1),
      milestoneId: id('E', 1),
      estimate: 3,
      labelIds: [id('B', 1), id('B', 2)],
    });
    expect(facts.map((fact) => fact.text)).toEqual([
      'In Progress',
      'Due Jan 20',
      'High',
      'Dana Reyes',
      'Blocks 1 task',
      'Beta',
      '3 points',
      'Launch',
    ]);
    expect(facts.map((fact) => fact.spoken)).toContain('High priority');
    expect(facts.at(-1)?.color).toBe('green');
  });

  it('says nothing about what is not set or cannot be named', () => {
    expect(texts({ estimate: 0, assigneeId: id('A', 9), milestoneId: id('E', 9) })).toEqual([
      'In Progress',
      'Blocks 1 task',
    ]);
  });

  it('writes a due date by how near it is, and never calls finished work late', () => {
    const due = (dueDate: string, category = 'started') =>
      factsOf({ dueDate, category }).find((fact) => fact.kind === 'due');
    expect(due('2027-01-08')).toMatchObject({ text: 'Due today', late: false });
    expect(due('2027-01-09')).toMatchObject({ text: 'Due tomorrow', late: false });
    expect(due('2027-01-05')).toMatchObject({ text: 'Overdue since Jan 5', late: true });
    expect(due('2027-01-05', 'completed')).toMatchObject({ text: 'Due Jan 5', late: false });
    expect(due('2026-12-30', 'completed')).toMatchObject({ text: 'Due Dec 30' });
    expect(due('2028-02-01')).toMatchObject({ text: 'Due Feb 1, 2028' });
  });

  it('says when a Task is from outside the view', () => {
    expect(factsOf({}, true)[0]?.text).toBe('In Progress, outside this view');
  });

  it('counts only open Tasks as waiting', () => {
    const closed = GRAPH.tasks.map((task) =>
      task.id === id('T', 2) ? { ...task, category: 'completed' as const } : task,
    );
    expect(countWaiting(GRAPH).get(id('T', 1))).toBe(1);
    expect(countWaiting({ ...GRAPH, tasks: closed }).get(id('T', 1))).toBeUndefined();
  });
});

describe('fitting facts', () => {
  const fact = (text: string): TaskFact => ({ key: text, kind: 'person', text, spoken: text });

  it('fills lines in order and leaves out whole facts after the last', () => {
    const facts = ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc', 'd'].map(fact);
    const rows = factRows(facts, 210, 1).map((row) => row.map((item) => item.text));
    expect(rows).toEqual([['aaaaaaaaaa', 'bbbbbbbbbb']]);
    expect(factRows(facts, 210, 2)).toHaveLength(2);
    expect(factRows(facts, 210, 0)).toEqual([]);
  });

  it('gives a fact wider than the line a line of its own', () => {
    expect(factRows([fact('a'), fact('b'.repeat(60)), fact('c')], 120, 3)).toHaveLength(3);
  });

  it('names what blocks a Task until its details do', () => {
    const model = modelOf();
    const task = model.tasks.get(id('T', 4));
    if (task === undefined) throw new Error('There is no Task');
    const book = factBook({ graph: GRAPH, names: NAMES, waiting: new Map(), locale: 'en-US' });
    const fit = (selected: boolean, height: number) =>
      fitTask({ model, book, task, selected }, { width: 300, height });
    expect(fit(false, 80)).toMatchObject({ blocker: 'Blocked by Publish the app and 1 more' });
    expect(fit(false, 80).facts[0]?.map((item) => item.text)).toEqual(['Todo', 'Due today']);
    expect(fit(true, 80).blocker).toBeNull();
    expect(fit(false, 28)).toMatchObject({ blocker: null, facts: [], titleLines: 1 });
    expect(fit(false, 28).spoken).toBe(
      'Open the website. Blocked by Publish the app and 1 more. Todo. Due today',
    );
  });
});
