/**
 * The fields a work graph can be filtered and grouped by.
 *
 * @remarks
 * Filtering and grouping read this one list. A field added here appears in the Filter menu, in the
 * Display menu, in shared links and on the graph, with no other change.
 */
import type {
  WorkGraphOut,
  WorkGraphProject,
  WorkGraphScope,
  WorkGraphTask,
} from '@docket/work/work-graph-contract';

import type { FieldDescriptor, FieldOption } from '@docket/work/view-fields';
import {
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  categoryRank,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
} from '@docket/work/work-labels';

/** Stands for "not set", so a person can filter for unassigned or ungrouped work. */
export const UNSET = '__none__';

/** What a filter looks at: a Task with its Project, or a Project that has no Tasks to show. */
export interface WorkGraphRow {
  readonly task: WorkGraphTask | null;
  readonly project: WorkGraphProject | null;
}

/** A field that can also divide the graph. */
export interface WorkGraphField extends FieldDescriptor<WorkGraphRow> {
  /**
   * What a group of this field holds. `project` keeps each Project whole inside a group. `task`
   * puts Tasks from any Project straight into the group.
   */
  readonly divides?: 'project' | 'task';
  /** Draw the groups as full-width lanes, for work that runs for a long time side by side. */
  readonly lanes?: boolean;
  /** Show the field only while one Project is open. */
  readonly singleProject?: boolean;
}

/** A named thing that a field can refer to. */
export interface NamedItem {
  readonly id: string;
  readonly name: string;
}

/** A label by name, with the colour it is stored with. */
export interface WorkGraphLabel extends NamedItem {
  readonly color: string;
}

/** Names the graph's own data does not carry. */
export interface WorkGraphNames {
  readonly people: readonly NamedItem[];
  readonly teams: readonly NamedItem[];
  readonly labels: readonly WorkGraphLabel[];
}

const options = (items: readonly NamedItem[], unset?: string): FieldOption[] => [
  ...(unset === undefined ? [] : [{ value: UNSET, label: unset }]),
  ...items.map((item) => ({ value: item.id, label: item.name })),
];

/** Set when the row stands for a Task, so an unset Task field matches its "None" option. */
const ofTask = (row: WorkGraphRow, read: (task: WorkGraphTask) => string | null) =>
  row.task === null ? null : (read(row.task) ?? UNSET);

const ofProject = (row: WorkGraphRow, read: (project: WorkGraphProject) => string | null) =>
  row.project === null ? UNSET : (read(row.project) ?? UNSET);

const rankIn = (order: readonly string[]) => (value: string | number | null) => {
  const index = order.indexOf(String(value));
  return index === -1 ? order.length : index;
};

const HEALTH: readonly FieldOption[] = [
  { value: 'off_track', label: 'Off track' },
  { value: 'at_risk', label: 'At risk' },
  { value: 'on_track', label: 'On track' },
];

/**
 * List the fields that make sense for a graph.
 *
 * @param graph - The graph in scope.
 * @param names - People, teams and labels, which the graph refers to only by id.
 * @param singleProject - Whether the graph is one Project's.
 * @returns the fields in menu order. A field that divides by Project is not offered for grouping
 * inside a single Project, where it could make only one group.
 */
export function workGraphCatalog(
  graph: WorkGraphOut,
  names: WorkGraphNames,
  singleProject: boolean,
): readonly WorkGraphField[] {
  const fields = [
    ...placementFields(graph),
    milestoneField(graph),
    ...peopleFields(names),
    ...stateFields(),
    ...typeFields(graph),
    labelField(names),
  ];
  return fields
    .filter((field) => singleProject || field.singleProject !== true)
    .map((field) =>
      singleProject && field.divides === 'project' ? { ...field, groupable: false } : field,
    );
}

/**
 * The field a graph is divided by until somebody chooses another.
 *
 * @param graph - The graph in scope.
 * @param scope - What kind of work it is about, or undefined for a whole workspace.
 */
export function defaultGroupKey(
  graph: WorkGraphOut,
  scope: WorkGraphScope['kind'] | undefined,
): string | null {
  if (scope === undefined) return 'initiative';
  return scope === 'project' && graph.milestones.length > 0 ? 'milestone' : null;
}

function placementFields(graph: WorkGraphOut): WorkGraphField[] {
  const initiatives = options(graph.initiatives, 'No initiative');
  const programs = options(graph.programs, 'No program');
  return [
    {
      key: 'initiative',
      label: 'Initiative',
      type: 'relation',
      accessor: (row) => ofProject(row, (project) => project.initiativeIds[0] ?? null),
      values: (row) =>
        row.project !== null && row.project.initiativeIds.length > 0
          ? row.project.initiativeIds
          : [UNSET],
      options: initiatives,
      groupable: true,
      divides: 'project',
    },
    {
      key: 'program',
      label: 'Program',
      type: 'relation',
      accessor: (row) => row.project?.programId ?? row.task?.programId ?? UNSET,
      options: programs,
      groupable: true,
      divides: 'project',
      lanes: true,
    },
    {
      key: 'project',
      label: 'Project',
      type: 'relation',
      accessor: (row) => ofProject(row, (project) => project.id),
      options: options(graph.projects, 'No project'),
    },
  ];
}

function peopleFields(names: WorkGraphNames): WorkGraphField[] {
  return [
    {
      key: 'team',
      label: 'Team',
      type: 'relation',
      accessor: (row) => row.task?.teamId ?? row.project?.teamId ?? UNSET,
      options: options(names.teams),
      groupable: true,
      divides: 'project',
      lanes: true,
    },
    {
      key: 'lead',
      label: 'Lead',
      type: 'relation',
      accessor: (row) => ofProject(row, (project) => project.leadId),
      options: options(names.people, 'No lead'),
      groupable: true,
      divides: 'project',
    },
    {
      key: 'assignee',
      label: 'Assignee',
      type: 'relation',
      accessor: (row) => ofTask(row, (task) => task.assigneeId),
      options: options(names.people, 'Unassigned'),
      groupable: true,
      divides: 'task',
    },
  ];
}

function stateFields(): WorkGraphField[] {
  return [
    {
      key: 'status',
      label: 'Status',
      type: 'enum',
      accessor: (row) => row.task?.category ?? null,
      options: CATEGORY_ORDER.map((category) => ({
        value: category,
        label: CATEGORY_LABEL[category],
        hint: category,
      })),
      groupable: true,
      divides: 'task',
      rank: (value) => categoryRank(CATEGORY_ORDER.find((category) => category === value)),
    },
    {
      key: 'blocked',
      label: 'Blocked',
      type: 'enum',
      accessor: (row) => (row.task === null ? null : row.task.blocked ? 'yes' : 'no'),
      options: [
        { value: 'yes', label: 'Blocked' },
        { value: 'no', label: 'Not blocked' },
      ],
    },
    {
      key: 'priority',
      label: 'Priority',
      type: 'enum',
      accessor: (row) => row.task?.priority ?? null,
      options: PRIORITY_ORDER.map((value) => ({ value, label: PRIORITY_LABEL[value] })),
      groupable: true,
      divides: 'task',
      rank: rankIn(PRIORITY_ORDER),
    },
    {
      key: 'health',
      label: 'Health',
      type: 'enum',
      accessor: (row) => ofProject(row, (project) => project.health),
      options: [...HEALTH, { value: UNSET, label: 'No health' }],
      groupable: true,
      divides: 'project',
      rank: rankIn(HEALTH.map((option) => option.value)),
    },
  ];
}

/** Labels, which a Task can have several of. A Project row has none, so it only matches "No label". */
function labelField(names: WorkGraphNames): WorkGraphField {
  return {
    key: 'label',
    label: 'Label',
    type: 'relation',
    accessor: (row) => ofTask(row, (task) => task.labelIds[0] ?? null),
    values: (row) =>
      row.task !== null && row.task.labelIds.length > 0 ? row.task.labelIds : [UNSET],
    options: options(names.labels, 'No label'),
  };
}

/** The two type fields. A type nobody uses here is left out, because it could match nothing. */
function typeFields(graph: WorkGraphOut): WorkGraphField[] {
  const used = (ids: ReadonlySet<string>) =>
    options(graph.workTypes.filter((type) => ids.has(type.id)));
  return [
    {
      key: 'taskType',
      label: 'Task type',
      type: 'relation',
      accessor: (row) => row.task?.workTypeId ?? null,
      options: used(new Set(graph.tasks.map((task) => task.workTypeId))),
      groupable: true,
      divides: 'task',
    },
    {
      key: 'projectType',
      label: 'Project type',
      type: 'relation',
      accessor: (row) => ofProject(row, (project) => project.workTypeId),
      options: used(new Set(graph.projects.map((project) => project.workTypeId))),
      groupable: true,
      divides: 'project',
    },
  ];
}

function milestoneField(graph: WorkGraphOut): WorkGraphField {
  const milestones = [...graph.milestones].sort((left, right) => left.sort - right.sort);
  return {
    key: 'milestone',
    label: 'Milestone',
    type: 'relation',
    accessor: (row) => ofTask(row, (task) => task.milestoneId),
    options: options(milestones, 'No milestone'),
    groupable: true,
    divides: 'task',
    singleProject: true,
    rank: rankIn(milestones.map((milestone) => milestone.id)),
  };
}
