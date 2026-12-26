/** A small company's work, and ways to view it, for the work graph's tests. */
import type {
  WorkGraphOut,
  WorkGraphProject,
  WorkGraphTask,
} from '@docket/work/work-graph-contract';
import { WorkGraphOut as WorkGraphSchema } from '@docket/work/work-graph-contract';
import { layoutWorkGraph } from '@docket/work/work-graph-map';

import type { Viewport } from '@/components/work-graph/work-graph-camera';
import { workGraphCatalog } from '@/components/work-graph/work-graph-catalog';
import {
  buildWorkGraphModel,
  type WorkGraphModel,
  type WorkGraphView,
} from '@/components/work-graph/work-graph-model';

export const ORG = 'org_1';

/** A valid id that is easy to tell apart: `id('T', 1)`. */
export const id = (kind: string, index: number): string =>
  `01${kind}${String(index)}`.padEnd(26, '0');

const TYPE = id('W', 1);
const TEAM = id('M', 1);

type TaskFacts = Partial<Record<keyof WorkGraphTask, unknown>>;

const task = (index: number, title: string, facts: TaskFacts = {}) => ({
  id: id('T', index),
  title,
  category: 'unstarted',
  statusName: 'Todo',
  workTypeId: TYPE,
  priority: 'none',
  teamId: TEAM,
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
  ...facts,
});

const project = (index: number, name: string, facts: Partial<WorkGraphProject> = {}) => ({
  id: id('P', index),
  name,
  category: 'started',
  statusName: 'In Progress',
  workTypeId: id('W', 2),
  health: null,
  leadId: null,
  teamId: TEAM,
  programId: null,
  initiativeIds: [id('N', 1)],
  targetDate: null,
  taskCount: 2,
  completedTaskCount: 0,
  ...facts,
});

const blocks = (from: number, to: number) => ({
  kind: 'task',
  blockingId: id('T', from),
  blockedId: id('T', to),
});

const inApp = { projectId: id('P', 1) };
const inSite = { projectId: id('P', 2) };

/** Two Projects of one Initiative, with work that crosses between them. */
export const GRAPH: WorkGraphOut = WorkGraphSchema.parse({
  tasks: [
    task(1, 'Sign the release', { ...inApp, category: 'started', statusName: 'In Progress' }),
    task(2, 'Publish the app', { ...inApp, blocked: true }),
    task(3, 'Write the release notes', { ...inApp, parentTaskId: id('T', 2), blocked: true }),
    task(4, 'Open the website', { ...inSite, blocked: true, dueDate: '2027-01-08' }),
    task(5, 'Choose a headline', { ...inSite, assigneeId: id('A', 1) }),
  ],
  projects: [project(1, 'App', { taskCount: 4, completedTaskCount: 1 }), project(2, 'Website')],
  programs: [],
  initiatives: [
    {
      id: id('N', 1),
      name: 'Launch',
      category: 'started',
      statusName: 'Active',
      workTypeId: id('W', 3),
      parentId: null,
      targetDate: null,
    },
  ],
  milestones: [],
  workTypes: [
    { id: TYPE, name: 'Task', icon: null, isBase: true },
    { id: id('W', 2), name: 'Project', icon: null, isBase: true },
  ],
  dependencies: [blocks(1, 2), blocks(2, 4), blocks(5, 4)],
});

export const CATALOG = workGraphCatalog(
  GRAPH,
  {
    people: [{ id: id('A', 1), name: 'Dana Reyes' }],
    teams: [{ id: TEAM, name: 'Product' }],
  },
  false,
);

/** A field of the catalog by its key. */
export const field = (key: string) => {
  const found = CATALOG.find((item) => item.key === key);
  if (found === undefined) throw new Error(`No field called ${key}`);
  return found;
};

/** Build a view of the graph. Everything left out is the plain view with nothing chosen. */
export const modelOf = (view: Partial<WorkGraphView> = {}): WorkGraphModel =>
  buildWorkGraphModel({
    orgId: ORG,
    graph: GRAPH,
    catalog: CATALOG,
    scope: undefined,
    view: { filters: [], search: '', groupBy: null, focusTaskId: null, ...view },
  });

export const VIEW: Viewport = {
  width: 1000,
  height: 700,
  insets: { left: 24, right: 24, top: 80, bottom: 80 },
};

export const mapOf = (model: WorkGraphModel) => layoutWorkGraph({ ...model.map, view: VIEW });

/** A graph of many Projects in many Initiatives, large enough to need every zoom level. */
export const largeMap = (groups: number, projects = 6) =>
  layoutWorkGraph({
    containers: Array.from({ length: groups * projects }, (_, index) => ({
      id: `p${String(index)}`,
      groupId: `g${String(index % groups)}`,
    })),
    tasks: Array.from({ length: groups * projects * 4 }, (_, index) => ({
      id: `t${String(index)}`,
      containerId: `p${String(index % (groups * projects))}`,
      parentId: null,
    })),
    taskLinks: [{ from: 't0', to: 't1' }],
    containerLinks: [],
    lanes: false,
    view: VIEW,
  });
