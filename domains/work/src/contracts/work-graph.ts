/**
 * The work graph's wire contract: a workspace's work, how it is grouped, and what blocks what.
 *
 * @remarks
 * The web app, the native apps and the assistant view all draw from this one shape. It carries facts
 * and never positions, so each of them can filter, regroup and zoom without asking the server again.
 */
import { z } from 'zod';

import { ActorId, TeamId } from '@docket/identity-access/ids';
import {
  InitiativeId,
  LabelId,
  MilestoneId,
  ProgramId,
  ProjectId,
  TaskId,
  WorkTypeId,
} from '../ids';
import { Priority } from '../task-contract';
import { Health } from './capability';
import { EntityDisplayGlyph } from './entity-display';
import { WorkStatusCategory } from './work-status';

/** What every kind of work carries on the graph. */
const graphWorkFields = {
  category: WorkStatusCategory,
  statusName: z.string().describe("The workspace's own name for the status."),
  workTypeId: WorkTypeId.describe('The work template this item uses. Look it up in `workTypes`.'),
};

/** One Task on the graph. */
export const WorkGraphTask = z
  .object({
    id: TaskId,
    title: z.string(),
    ...graphWorkFields,
    priority: Priority,
    teamId: TeamId,
    projectId: ProjectId.nullable(),
    programId: ProgramId.nullable().describe(
      'Set only when the Task is filed in a Program itself.',
    ),
    milestoneId: MilestoneId.nullable(),
    parentTaskId: TaskId.nullable(),
    assigneeId: ActorId.nullable(),
    labelIds: z.array(LabelId),
    startDate: z.string().nullable(),
    dueDate: z.string().nullable(),
    estimate: z.number().int().nullable(),
    blocked: z
      .boolean()
      .describe(
        'Whether the Task waits on another open Task, directly or through a parent. True even when the caller may not see the blocker.',
      ),
    outside: z
      .boolean()
      .describe(
        'True for a Task outside the requested scope. It is here because it blocks work inside the scope, or is the parent of a Task that does.',
      ),
  })
  .meta({ id: 'WorkGraphTask', description: 'A Task on the work graph.' });
/** Work-graph Task value. */
export type WorkGraphTask = z.infer<typeof WorkGraphTask>;

/** One Project on the graph. */
export const WorkGraphProject = z
  .object({
    id: ProjectId,
    name: z.string(),
    ...graphWorkFields,
    health: Health.nullable(),
    leadId: ActorId.nullable(),
    teamId: TeamId.nullable(),
    programId: ProgramId.nullable(),
    initiativeIds: z
      .array(InitiativeId)
      .describe('Every Initiative this Project contributes to, its main one first.'),
    targetDate: z.string().nullable(),
    taskCount: z
      .number()
      .int()
      .describe(
        'Visible Tasks in the Project. Counts completed Tasks and leaves out canceled ones.',
      ),
    completedTaskCount: z.number().int(),
  })
  .meta({ id: 'WorkGraphProject', description: 'A Project on the work graph.' });
/** Work-graph Project value. */
export type WorkGraphProject = z.infer<typeof WorkGraphProject>;

/** One Program on the graph. */
export const WorkGraphProgram = z
  .object({
    id: ProgramId,
    name: z.string(),
    ...graphWorkFields,
    initiativeIds: z.array(InitiativeId),
  })
  .meta({ id: 'WorkGraphProgram', description: 'A Program on the work graph.' });
/** Work-graph Program value. */
export type WorkGraphProgram = z.infer<typeof WorkGraphProgram>;

/** One Initiative on the graph. */
export const WorkGraphInitiative = z
  .object({
    id: InitiativeId,
    name: z.string(),
    ...graphWorkFields,
    parentId: InitiativeId.nullable(),
    targetDate: z.string().nullable(),
  })
  .meta({ id: 'WorkGraphInitiative', description: 'An Initiative on the work graph.' });
/** Work-graph Initiative value. */
export type WorkGraphInitiative = z.infer<typeof WorkGraphInitiative>;

/** One Milestone on the graph. */
export const WorkGraphMilestone = z
  .object({
    id: MilestoneId,
    name: z.string(),
    projectId: ProjectId,
    targetDate: z.string().nullable(),
    sort: z.number().int(),
  })
  .meta({ id: 'WorkGraphMilestone', description: 'A Milestone on the work graph.' });
/** Work-graph Milestone value. */
export type WorkGraphMilestone = z.infer<typeof WorkGraphMilestone>;

/** A work template as the graph shows it. */
export const WorkGraphType = z
  .object({
    id: WorkTypeId,
    name: z.string(),
    icon: EntityDisplayGlyph.nullable(),
    isBase: z.boolean().describe('True for the plain Task, Project, Program or Initiative.'),
  })
  .meta({ id: 'WorkGraphType', description: 'A work template used by something on the graph.' });
/** Work-graph template value. */
export type WorkGraphType = z.infer<typeof WorkGraphType>;

const taskDependency = z.object({
  kind: z.literal('task'),
  blockingId: TaskId,
  blockedId: TaskId,
});
const projectDependency = z.object({
  kind: z.literal('project'),
  blockingId: ProjectId,
  blockedId: ProjectId,
});

/** One saved dependency. The blocking item has to finish first. */
export const WorkGraphDependency = z
  .discriminatedUnion('kind', [taskDependency, projectDependency])
  .meta({ id: 'WorkGraphDependency', description: 'A saved dependency between two items.' });
/** Work-graph dependency value. */
export type WorkGraphDependency = z.infer<typeof WorkGraphDependency>;

/** What the graph is about. Leaving it out means the whole workspace. */
export const WorkGraphScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('initiative'), id: InitiativeId }),
  z.object({ kind: z.literal('program'), id: ProgramId }),
  z.object({ kind: z.literal('project'), id: ProjectId }),
]);
/** Work-graph scope value. */
export type WorkGraphScope = z.infer<typeof WorkGraphScope>;

/** Everything needed to draw one work graph. */
export const WorkGraphOut = z
  .object({
    tasks: z.array(WorkGraphTask),
    projects: z.array(WorkGraphProject),
    programs: z.array(WorkGraphProgram),
    initiatives: z.array(WorkGraphInitiative),
    milestones: z.array(WorkGraphMilestone),
    workTypes: z.array(WorkGraphType),
    dependencies: z
      .array(WorkGraphDependency)
      .describe('Dependencies whose two ends are both in this response.'),
  })
  .meta({ id: 'WorkGraphOut', description: 'The work in a scope and what blocks what.' });
/** Work-graph payload value. */
export type WorkGraphOut = z.infer<typeof WorkGraphOut>;

/** A {@link WorkGraphOut} as one person reads it. */
export const WorkGraphRead = WorkGraphOut.extend({
  canContribute: z
    .boolean()
    .describe('Whether the caller may add and remove dependencies in this workspace.'),
}).meta({ id: 'WorkGraphRead', description: 'A work graph and what the caller may do with it.' });
/** Work-graph read value. */
export type WorkGraphRead = z.infer<typeof WorkGraphRead>;
