import { describe, expect, it } from 'vitest';

import { WorkGraphOut } from '../src/contracts/work-graph';
import {
  narrowWorkGraph,
  outsideTaskIds,
  scopeWorkGraph,
  withoutClosedWork,
} from '../src/work-graph';

/** Turn a short readable name into a valid id, so a failure names the item. */
const id = (name: string) =>
  name
    .toUpperCase()
    .replace(/[ILOU ]/g, 'X')
    .padEnd(26, '0');

const base = { category: 'unstarted' as const, statusName: 'Todo', workTypeId: id('basic') };

const task = (name: string, patch: Record<string, unknown> = {}) => ({
  id: id(name),
  title: name,
  ...base,
  priority: 'none' as const,
  teamId: id('team'),
  projectId: null,
  programId: null,
  milestoneId: null,
  parentTaskId: null,
  assigneeId: null,
  labelIds: [],
  startDate: null,
  dueDate: null,
  estimate: null,
  blocked: false,
  outside: false,
  ...patch,
});

const project = (name: string, patch: Record<string, unknown> = {}) => ({
  id: id(name),
  name,
  ...base,
  health: null,
  leadId: null,
  teamId: null,
  programId: null,
  initiativeIds: [],
  targetDate: null,
  taskCount: 0,
  completedTaskCount: 0,
  ...patch,
});

const blocks = (blocking: string, blocked: string, kind = 'task') => ({
  kind,
  blockingId: id(blocking),
  blockedId: id(blocked),
});

/** A launch that depends on work in an unrelated project. */
const graph = WorkGraphOut.parse({
  tasks: [
    task('sign app', { projectId: id('release') }),
    task('ask legal', { projectId: id('release'), parentTaskId: id('sign app') }),
    task('buy cert', { projectId: id('office'), parentTaskId: id('paperwork') }),
    task('paperwork', { projectId: id('office') }),
    task('old cert', { projectId: id('office'), category: 'completed' }),
    task('water plants', { projectId: id('office') }),
    task('answer mail', { programId: id('support') }),
  ],
  projects: [
    project('release', { initiativeIds: [id('beta')] }),
    project('help pages', { programId: id('support') }),
    project('office'),
    project('budget', { workTypeId: id('finance') }),
  ],
  programs: [{ id: id('support'), name: 'support', ...base, initiativeIds: [id('launch')] }],
  initiatives: [
    { id: id('launch'), name: 'launch', ...base, parentId: null, targetDate: null },
    { id: id('beta'), name: 'beta', ...base, parentId: id('launch'), targetDate: null },
    { id: id('hiring'), name: 'hiring', ...base, parentId: null, targetDate: null },
  ],
  milestones: [
    { id: id('m1'), name: 'Signed', projectId: id('release'), targetDate: null, sort: 0 },
    { id: id('m2'), name: 'Paid', projectId: id('budget'), targetDate: null, sort: 0 },
  ],
  workTypes: [
    { id: id('basic'), name: 'Blank', icon: null, isBase: true },
    { id: id('finance'), name: 'Finance', icon: null, isBase: false },
  ],
  dependencies: [
    blocks('buy cert', 'sign app'),
    blocks('old cert', 'sign app'),
    blocks('sign app', 'answer mail'),
    blocks('budget', 'release', 'project'),
  ],
});

/** The id of the first item, which every case narrows to. */
function first<Item extends { readonly id: unknown }>(items: readonly Item[]): Item['id'] {
  const [item] = items;
  if (item === undefined) throw new Error('The graph fixture has no items');
  return item.id;
}

const names = (tasks: readonly { title: string; outside: boolean }[], outside: boolean) =>
  tasks
    .filter((item) => item.outside === outside)
    .map((item) => item.title)
    .sort();

describe('scopeWorkGraph', () => {
  it('returns the whole workspace when nothing narrows it', () => {
    expect(scopeWorkGraph(graph, undefined)).toBe(graph);
  });

  it('keeps the open blocker of a project, with its parent, and marks both as outside', () => {
    const scoped = scopeWorkGraph(graph, { kind: 'project', id: first(graph.projects) });
    expect(names(scoped.tasks, false)).toEqual(['ask legal', 'sign app']);
    expect(names(scoped.tasks, true)).toEqual(['buy cert', 'paperwork']);
  });

  it('keeps only dependencies with both ends present', () => {
    const scoped = scopeWorkGraph(graph, { kind: 'project', id: first(graph.projects) });
    expect(scoped.dependencies).toEqual([
      blocks('buy cert', 'sign app'),
      blocks('budget', 'release', 'project'),
    ]);
    expect(scoped.projects.map((item) => item.name).sort()).toEqual([
      'budget',
      'office',
      'release',
    ]);
  });

  it('includes projects in a program', () => {
    const scoped = scopeWorkGraph(graph, { kind: 'program', id: first(graph.programs) });
    expect(names(scoped.tasks, false)).toEqual(['answer mail']);
    expect(names(scoped.tasks, true)).toEqual(['sign app']);
    expect(scoped.projects.map((item) => item.name)).toContain('help pages');
  });

  it('includes nested initiatives and the programs that contribute to them', () => {
    const scoped = scopeWorkGraph(graph, { kind: 'initiative', id: first(graph.initiatives) });
    expect(names(scoped.tasks, false)).toEqual(['answer mail', 'ask legal', 'sign app']);
    expect(scoped.initiatives.map((item) => item.name)).toEqual(['launch', 'beta']);
  });

  it('drops templates and milestones that nothing refers to', () => {
    const scoped = scopeWorkGraph(graph, { kind: 'program', id: first(graph.programs) });
    expect(scoped.workTypes.map((item) => item.name)).toEqual(['Blank']);
    expect(scoped.milestones.map((item) => item.name)).toEqual(['Signed']);
  });
});

describe('outsideTaskIds', () => {
  it('leaves finished blockers out', () => {
    expect(outsideTaskIds(graph, new Set([id('sign app')])).has(id('old cert'))).toBe(false);
  });

  it('brings the parent of a selected subtask, and what blocks that parent', () => {
    expect(outsideTaskIds(graph, new Set([id('ask legal')]))).toEqual(
      new Set([id('sign app'), id('buy cert'), id('paperwork')]),
    );
  });
});

describe('withoutClosedWork', () => {
  const closing = (
    patch: (task: (typeof graph.tasks)[number]) => object,
    projects = graph.projects,
  ) =>
    withoutClosedWork({
      ...graph,
      projects,
      tasks: graph.tasks.map((item) => ({ ...item, ...patch(item) })),
    });

  it('drops finished Tasks and the dependencies on them', () => {
    const open = withoutClosedWork(graph);
    expect(open.tasks.map((item) => item.title)).not.toContain('old cert');
    expect(open.dependencies).not.toContainEqual(blocks('old cert', 'sign app'));
    expect(open.dependencies).toContainEqual(blocks('buy cert', 'sign app'));
  });

  it('frees an open subtask from a parent that is finished', () => {
    const open = closing((item) => (item.title === 'sign app' ? { category: 'completed' } : {}));
    expect(open.tasks.find((item) => item.title === 'ask legal')?.parentTaskId).toBeNull();
    expect(open.tasks.find((item) => item.title === 'buy cert')?.parentTaskId).toBe(
      id('paperwork'),
    );
  });

  it('keeps a finished Project only while it holds open work', () => {
    const done = graph.projects.map((item) => ({ ...item, category: 'completed' as const }));
    const kept = closing(() => ({}), done).projects.map((item) => item.name);
    expect(kept.sort()).toEqual(['office', 'release']);
  });
});

describe('narrowWorkGraph', () => {
  it('keeps the chosen work and only what it refers to', () => {
    const part = narrowWorkGraph(graph, {
      tasks: [],
      projectIds: new Set([id('help pages'), id('release')]),
    });
    expect(part.projects.map((item) => item.name)).toEqual(['release', 'help pages']);
    expect(part.programs.map((item) => item.name)).toEqual(['support']);
    expect(part.initiatives.map((item) => item.name)).toEqual(['launch', 'beta']);
    expect(part.dependencies).toEqual([]);
  });
});
