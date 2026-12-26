/**
 * Target row projection schemas returned by the work-view query operation.
 */
import { z } from 'zod';
import { ActorId, OrganizationId, TeamId } from '@docket/identity-access/ids';

import {
  CycleId,
  InitiativeHierarchyLinkId,
  InitiativeId,
  LabelId,
  MilestoneId,
  ProgramId,
  ProjectId,
  TaskId,
} from '../../ids';
import { Priority } from '../../task-contract';
import { TimestampString } from '../../view-date';
import { Health, Visibility } from '../capability';
import { EntityDisplayOut } from '../entity-display';
import { InitiativePriority, InitiativeUpdateCadence } from '../initiative';
import { TaskOut } from '../task';
import { workTemplateOutputFields } from '../work-template-reference';
import {
  InitiativeContributingProject,
  ProgramActivitySummary,
  ProjectViewMilestone,
  WorkViewActor,
} from '../work-view-projections';
import {
  count,
  FractionalRank,
  InitiativeStatusKey,
  nullableActor,
  nullableDate,
  nullableTimestamp,
  ProgramStatusKey,
  ProjectStatusKey,
  ratio,
  TaskStatusKey,
} from './primitives';

const baseRow = {
  ...workTemplateOutputFields,
  organizationId: OrganizationId,
  manualRank: FractionalRank,
  isContext: z.boolean().default(false),
};

/** Live or errored agent session pill metadata projected onto a task work-view row. */
export const WorkViewLiveSession = z
  .object({
    id: z.string().min(1),
    status: z.enum(['pending', 'running', 'awaiting_input', 'awaiting_approval', 'failed']),
  })
  .strict();
/** A validated task work-view live session pill projection. */
export type WorkViewLiveSession = z.infer<typeof WorkViewLiveSession>;

/** Task projection returned by the work-view query operation. */
export const TaskViewRow = z
  .object({
    ...baseRow,
    target: z.literal('task'),
    id: TaskId,
    title: z.string(),
    description: z.string().nullable().default(null),
    status: TaskStatusKey,
    priority: Priority,
    display: EntityDisplayOut.nullable().default(null),
    assignee: nullableActor,
    assigneeActor: WorkViewActor.nullable().default(null),
    sourcePeople: TaskOut.shape.sourcePeople,
    delegate: nullableActor,
    team: TeamId,
    project: ProjectId.nullable(),
    program: ProgramId.nullable(),
    cycle: CycleId.nullable(),
    milestone: MilestoneId.nullable(),
    parent: TaskId.nullable(),
    labels: z.array(LabelId),
    creator: nullableActor,
    startDate: nullableDate,
    dueDate: nullableDate,
    createdAt: TimestampString,
    updatedAt: TimestampString,
    estimate: z.number().int().nonnegative().nullable(),
    estimateMinutes: z.number().int().nonnegative().nullable(),
    blocked: z.boolean(),
    blocking: z.boolean(),
    unfiled: z.boolean(),
    archived: z.boolean(),
    liveSession: WorkViewLiveSession.nullable().default(null),
  })
  .strict();
/** A validated Task work-view row. */
export type TaskViewRow = z.infer<typeof TaskViewRow>;

/** Project projection returned by the work-view query operation. */
export const ProjectViewRow = z
  .object({
    ...baseRow,
    target: z.literal('project'),
    id: ProjectId,
    name: z.string(),
    summary: z.string().nullable().default(null),
    status: ProjectStatusKey,
    priority: Priority,
    health: Health.nullable(),
    lead: nullableActor,
    leadActor: WorkViewActor.nullable().default(null),
    sourcePeople: TaskOut.shape.sourcePeople,
    display: EntityDisplayOut.nullable().default(null),
    members: z.array(ActorId),
    teams: z.array(TeamId),
    program: ProgramId.nullable(),
    initiatives: z.array(InitiativeId),
    labels: z.array(LabelId),
    startDate: nullableDate,
    targetDate: nullableDate,
    targetTimeframe: z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
      })
      .strict()
      .nullable()
      .default(null),
    creator: nullableActor,
    createdAt: TimestampString,
    updatedAt: TimestampString,
    progress: ratio,
    taskCount: count,
    dependencyCount: count,
    milestones: z.array(ProjectViewMilestone).default([]),
    blockedByIds: z.array(ProjectId).default([]),
    blocksIds: z.array(ProjectId).default([]),
  })
  .strict();
/** A validated Project work-view row. */
export type ProjectViewRow = z.infer<typeof ProjectViewRow>;

/** Program projection returned by the work-view query operation. */
export const ProgramViewRow = z
  .object({
    ...baseRow,
    target: z.literal('program'),
    id: ProgramId,
    name: z.string(),
    summary: z.string().nullable().default(null),
    status: ProgramStatusKey,
    health: Health.nullable(),
    owner: nullableActor,
    ownerActor: WorkViewActor.nullable().default(null),
    display: EntityDisplayOut.nullable().default(null),
    initiatives: z.array(InitiativeId),
    labels: z.array(LabelId),
    visibility: Visibility,
    creator: nullableActor,
    updatedAt: TimestampString,
    projectCount: count,
    taskCount: count,
    activity: ProgramActivitySummary,
  })
  .strict();
/** A validated Program work-view row. */
export type ProgramViewRow = z.infer<typeof ProgramViewRow>;

/** Initiative projection returned by the work-view query operation. */
export const InitiativeViewRow = z
  .object({
    ...baseRow,
    target: z.literal('initiative'),
    id: InitiativeId,
    name: z.string(),
    summary: z.string().nullable().default(null),
    status: InitiativeStatusKey,
    priority: InitiativePriority,
    health: Health.nullable(),
    owner: nullableActor,
    ownerActor: WorkViewActor.nullable().default(null),
    display: EntityDisplayOut.nullable().default(null),
    leadTeam: TeamId.nullable(),
    labels: z.array(LabelId),
    targetDate: nullableDate,
    updateCadence: InitiativeUpdateCadence,
    latestUpdate: nullableTimestamp,
    updatedAt: TimestampString,
    parent: InitiativeId.nullable(),
    parentLinkId: InitiativeHierarchyLinkId.nullable().default(null),
    organization: OrganizationId,
    contributingProjects: z.array(InitiativeContributingProject).default([]),
  })
  .strict();
/** A validated Initiative work-view row. */
export type InitiativeViewRow = z.infer<typeof InitiativeViewRow>;
