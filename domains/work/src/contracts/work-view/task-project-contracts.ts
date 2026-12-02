/**
 * Field catalog definitions for Task and Project work views.
 */
import { z } from 'zod';
import { ActorId, TeamId } from '@docket/identity-access/ids';

import {
  CycleId,
  InitiativeId,
  LabelId,
  MilestoneId,
  ProgramId,
  ProjectId,
  TaskId,
  WorkTypeId,
} from '../../ids';
import { Priority } from '../../task-contract';
import { defineViewContract } from '../../view-contract';
import { TimestampString } from '../../view-date';
import { Health } from '../capability';
import {
  ActorOperand,
  count,
  DateOperand,
  nullableActor,
  nullableDate,
  ProjectStatusKey,
  ratio,
  TaskStatusKey,
  TimestampOperand,
} from './primitives';

/** The closed Task field catalog. */
export const TASK_VIEW_CONTRACT = defineViewContract({
  target: 'task',
  fields: {
    workTypeId: {
      kind: 'relation-one',
      schema: WorkTypeId,
      capabilities: { filter: true, group: true, display: true },
    },
    status: {
      kind: 'enum',
      schema: TaskStatusKey,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    priority: {
      kind: 'enum',
      schema: Priority,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    assignee: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    delegate: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    team: {
      kind: 'relation-one',
      schema: TeamId,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    project: {
      kind: 'relation-one',
      schema: ProjectId.nullable(),
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    program: {
      kind: 'relation-one',
      schema: ProgramId.nullable(),
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    cycle: {
      kind: 'relation-one',
      schema: CycleId.nullable(),
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    milestone: {
      kind: 'relation-one',
      schema: MilestoneId.nullable(),
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    parent: {
      kind: 'relation-one',
      schema: TaskId.nullable(),
      capabilities: { filter: true, display: true },
    },
    labels: {
      kind: 'relation-many',
      schema: z.array(LabelId),
      operandSchema: LabelId,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    title: {
      kind: 'text',
      schema: z.string(),
      capabilities: { filter: true, sort: true, display: true },
    },
    creator: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true },
    },
    startDate: {
      kind: 'date',
      schema: nullableDate,
      operandSchema: DateOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    dueDate: {
      kind: 'date',
      schema: nullableDate,
      operandSchema: DateOperand,
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    createdAt: {
      kind: 'datetime',
      schema: TimestampString,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    updatedAt: {
      kind: 'datetime',
      schema: TimestampString,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    estimate: {
      kind: 'number',
      schema: z.number().int().nonnegative().nullable(),
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    estimateMinutes: {
      kind: 'number',
      schema: z.number().int().nonnegative().nullable(),
      capabilities: { filter: true, sort: true, display: true },
    },
    blocked: {
      kind: 'boolean',
      schema: z.boolean(),
      capabilities: { filter: true, sort: true, display: true },
    },
    blocking: {
      kind: 'boolean',
      schema: z.boolean(),
      capabilities: { filter: true, sort: true, display: true },
    },
    unfiled: {
      kind: 'boolean',
      schema: z.boolean(),
      capabilities: { filter: true },
    },
    archived: {
      kind: 'boolean',
      schema: z.boolean(),
      capabilities: { filter: true, sort: true, display: true },
    },
  },
});

/** The closed Project field catalog. */
export const PROJECT_VIEW_CONTRACT = defineViewContract({
  target: 'project',
  fields: {
    workTypeId: {
      kind: 'relation-one',
      schema: WorkTypeId,
      capabilities: { filter: true, group: true, display: true },
    },
    status: {
      kind: 'enum',
      schema: ProjectStatusKey,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    priority: {
      kind: 'enum',
      schema: Priority,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    health: {
      kind: 'enum',
      schema: Health.nullable(),
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    lead: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    members: {
      kind: 'relation-many',
      schema: z.array(ActorId),
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true },
    },
    teams: {
      kind: 'relation-many',
      schema: z.array(TeamId),
      operandSchema: TeamId,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    program: {
      kind: 'relation-one',
      schema: ProgramId.nullable(),
      capabilities: { filter: true, group: true, display: true },
    },
    initiatives: {
      kind: 'relation-many',
      schema: z.array(InitiativeId),
      operandSchema: InitiativeId,
      capabilities: { filter: true, group: true, display: true },
    },
    labels: {
      kind: 'relation-many',
      schema: z.array(LabelId),
      operandSchema: LabelId,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    startDate: {
      kind: 'date',
      schema: nullableDate,
      operandSchema: DateOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    targetDate: {
      kind: 'date',
      schema: nullableDate,
      operandSchema: DateOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    targetTimeframe: {
      kind: 'enum',
      schema: z
        .object({
          key: z.string().min(1),
          label: z.string().min(1),
        })
        .strict()
        .nullable(),
      capabilities: { group: true, display: true },
    },
    creator: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true },
    },
    createdAt: {
      kind: 'datetime',
      schema: TimestampString,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    updatedAt: {
      kind: 'datetime',
      schema: TimestampString,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    progress: {
      kind: 'number',
      schema: ratio,
      capabilities: { filter: true, sort: true, display: true },
    },
    taskCount: {
      kind: 'number',
      schema: count,
      capabilities: { filter: true, sort: true, display: true },
    },
    dependencyCount: {
      kind: 'number',
      schema: count,
      capabilities: { filter: true, sort: true, display: true },
    },
    name: {
      kind: 'text',
      schema: z.string(),
      capabilities: { filter: true, sort: true, display: true },
    },
  },
});
