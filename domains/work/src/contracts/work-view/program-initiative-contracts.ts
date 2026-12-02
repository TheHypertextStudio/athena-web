/**
 * Field catalog definitions for Program and Initiative work views.
 */
import { z } from 'zod';
import { OrganizationId, TeamId } from '@docket/identity-access/ids';

import { InitiativeId, LabelId, WorkTypeId } from '../../ids';
import { defineViewContract } from '../../view-contract';
import { TimestampString } from '../../view-date';
import { Health, Visibility } from '../capability';
import { InitiativePriority, InitiativeUpdateCadence } from '../initiative';
import {
  ActorOperand,
  count,
  DateOperand,
  InitiativeStatusKey,
  nullableActor,
  nullableDate,
  nullableTimestamp,
  ProgramStatusKey,
  TimestampOperand,
} from './primitives';

/** The closed Program field catalog. */
export const PROGRAM_VIEW_CONTRACT = defineViewContract({
  target: 'program',
  fields: {
    workTypeId: {
      kind: 'relation-one',
      schema: WorkTypeId,
      capabilities: { filter: true, group: true, display: true },
    },
    status: {
      kind: 'enum',
      schema: ProgramStatusKey,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    health: {
      kind: 'enum',
      schema: Health.nullable(),
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    owner: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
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
    visibility: {
      kind: 'enum',
      schema: Visibility,
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    creator: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true },
    },
    updatedAt: {
      kind: 'datetime',
      schema: TimestampString,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    projectCount: {
      kind: 'number',
      schema: count,
      capabilities: { filter: true, sort: true, display: true },
    },
    taskCount: {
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

/** The closed Initiative field catalog. */
export const INITIATIVE_VIEW_CONTRACT = defineViewContract({
  target: 'initiative',
  fields: {
    workTypeId: {
      kind: 'relation-one',
      schema: WorkTypeId,
      capabilities: { filter: true, group: true, display: true },
    },
    status: {
      kind: 'enum',
      schema: InitiativeStatusKey,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    priority: {
      kind: 'enum',
      schema: InitiativePriority,
      capabilities: { filter: true, sort: true, group: true, display: true, mutateGroup: true },
    },
    health: {
      kind: 'enum',
      schema: Health.nullable(),
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    owner: {
      kind: 'relation-one',
      schema: nullableActor,
      operandSchema: ActorOperand,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    leadTeam: {
      kind: 'relation-one',
      schema: TeamId.nullable(),
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    labels: {
      kind: 'relation-many',
      schema: z.array(LabelId),
      operandSchema: LabelId,
      capabilities: { filter: true, group: true, display: true, mutateGroup: true },
    },
    targetDate: {
      kind: 'date',
      schema: nullableDate,
      operandSchema: DateOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    updateCadence: {
      kind: 'enum',
      schema: InitiativeUpdateCadence,
      capabilities: { filter: true, sort: true, group: true, display: true },
    },
    latestUpdate: {
      kind: 'datetime',
      schema: nullableTimestamp,
      operandSchema: TimestampOperand,
      capabilities: { filter: true, sort: true, display: true },
    },
    parent: {
      kind: 'relation-one',
      schema: InitiativeId.nullable(),
      capabilities: { filter: true, display: true },
    },
    organization: {
      kind: 'relation-one',
      schema: OrganizationId,
      capabilities: { filter: true, group: true, display: true },
    },
    name: {
      kind: 'text',
      schema: z.string(),
      capabilities: { filter: true, sort: true, display: true },
    },
  },
});
