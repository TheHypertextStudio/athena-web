/** A larger graph than the one in `./fixture`, with every kind of work and link in it. */
import { WorkGraphOut } from '@docket/work/work-graph-contract';

import { GRAPH, id } from './fixture';

const [baseTask] = GRAPH.tasks;
const [baseProject] = GRAPH.projects;
const [baseInitiative] = GRAPH.initiatives;

const task = (index: number, title: string, facts: object) => ({
  ...baseTask,
  id: id('T', index),
  title,
  category: 'unstarted',
  statusName: 'Todo',
  projectId: null,
  ...facts,
});
const project = (index: number, name: string, facts: object) => ({
  ...baseProject,
  id: id('P', index),
  name,
  ...facts,
});
const link = (kind: 'task' | 'project', from: number, to: number) => {
  const letter = kind === 'task' ? 'T' : 'P';
  return { kind, blockingId: id(letter, from), blockedId: id(letter, to) };
};
const inHall = { projectId: id('P', 1) };
const inFood = { projectId: id('P', 2) };

/** A party: two Initiatives, a Program, milestones, closed work and a Project with no Tasks. */
export const COMPANY = WorkGraphOut.parse({
  tasks: [
    task(1, 'Book the hall', { ...inHall, category: 'completed', milestoneId: id('S', 1) }),
    task(2, 'Hang the lights', {
      ...inHall,
      milestoneId: id('S', 2),
      priority: 'urgent',
      assigneeId: id('A', 1),
      dueDate: '2027-02-01',
    }),
    task(3, 'Test the lights', { ...inHall, parentTaskId: id('T', 2), workTypeId: id('W', 4) }),
    task(4, 'Order the cake', { ...inFood, blocked: true, assigneeId: id('A', 2) }),
    task(5, 'Choose a flavour', { ...inFood, category: 'canceled', statusName: 'Canceled' }),
    task(6, 'Write the guest list', { programId: id('G', 1), category: 'started' }),
    task(7, 'Clean up', { ...inHall, blocked: true }),
  ],
  projects: [
    project(1, 'Hall', { programId: id('G', 1), health: 'at_risk', leadId: id('A', 1) }),
    project(2, 'Food', { initiativeIds: [id('N', 1), id('N', 2)], completedTaskCount: 1 }),
    project(3, 'Music', { initiativeIds: [], taskCount: 0 }),
  ],
  programs: [
    {
      id: id('G', 1),
      name: 'Events',
      category: 'started',
      statusName: 'Active',
      workTypeId: id('W', 5),
      initiativeIds: [id('N', 1)],
    },
  ],
  initiatives: [baseInitiative, { ...baseInitiative, id: id('N', 2), name: 'Friends' }],
  milestones: [
    { id: id('S', 2), name: 'The day', projectId: id('P', 1), sort: 2, targetDate: null },
    { id: id('S', 1), name: 'Before', projectId: id('P', 1), sort: 1, targetDate: null },
  ],
  workTypes: [
    ...GRAPH.workTypes,
    { id: id('W', 4), name: 'Check', icon: null, isBase: false },
    { id: id('W', 5), name: 'Program', icon: null, isBase: true },
  ],
  dependencies: [
    link('task', 1, 2),
    link('task', 2, 4),
    link('task', 4, 7),
    link('project', 1, 2),
    link('project', 2, 3),
  ],
});

/** The people and teams of {@link COMPANY}. */
export const COMPANY_NAMES = {
  people: [
    { id: id('A', 1), name: 'Dana Reyes' },
    { id: id('A', 2), name: 'Sam Okafor' },
  ],
  teams: [{ id: id('M', 1), name: 'Product' }],
  labels: [],
};
