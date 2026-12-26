import type { program, task } from '@docket/db';
import { defaultCycleName } from '@docket/work/cycle-contract';
import type { LabelRefRow } from '../lib/labels';
import type { ProgramOut, ProgramWorkOut } from '@docket/work/program-contract';
import type { z } from 'zod';
import { workTemplateIdentityOut } from '../lib/work-template-creation';
import { toOut as taskToOut } from './task-helpers';

type ProgramRow = typeof program.$inferSelect;
type TaskRow = typeof task.$inferSelect;

/** Minimal cycle row needed to build a {@link ProgramWorkOut} group header. */
export interface ProgramWorkCycleRow {
  readonly id: string;
  readonly name: string | null;
  readonly number: number;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** Serialize a Program with its complete persisted work-template identity. */
export function programOut(p: ProgramRow): z.input<typeof ProgramOut> {
  return {
    ...workTemplateIdentityOut(p),
    id: p.id,
    organizationId: p.organizationId,
    name: p.name,
    summary: p.summary,
    description: p.description,
    ownerId: p.ownerId,
    teamId: p.teamId,
    updateCadence: p.updateCadence,
    status: p.status,
    health: p.health,
    visibility: p.visibility,
    createdAt: p.createdAt.toISOString(),
  };
}

/** Format a program's visible tasks grouped by cycle and segmented by project. */
export function formatProgramWork(
  tasks: readonly TaskRow[],
  cycleById: ReadonlyMap<string, ProgramWorkCycleRow>,
  projectNameById: ReadonlyMap<string, string>,
  labelsByTask: ReadonlyMap<string, readonly LabelRefRow[]>,
  nowMs: number = Date.now(),
): z.input<typeof ProgramWorkOut> {
  const groups = new Map<string, Map<string, TaskRow[]>>();
  for (const t of tasks) {
    const cycleKey = t.cycleId ?? '\0';
    const projectKey = t.projectId ?? '\0';
    const byProject = groups.get(cycleKey) ?? new Map<string, TaskRow[]>();
    if (!groups.has(cycleKey)) groups.set(cycleKey, byProject);
    const bucket = byProject.get(projectKey) ?? [];
    if (!byProject.has(projectKey)) byProject.set(projectKey, bucket);
    bucket.push(t);
  }
  return {
    groups: [...groups.entries()].map(([cycleKey, byProject]) => {
      const cy = cycleKey === '\0' ? null : cycleById.get(cycleKey);
      return {
        cycle:
          cy == null
            ? { id: null }
            : {
                id: cy.id,
                name: cy.name ?? null,
                displayName: cy.name ?? defaultCycleName(cy.startsAt, cy.endsAt),
                number: cy.number,
                isCurrent: cy.startsAt.getTime() <= nowMs && nowMs <= cy.endsAt.getTime(),
              },
        segments: [...byProject.entries()].map(([projectKey, segmentTasks]) => ({
          project:
            projectKey === '\0'
              ? { id: null }
              : { id: projectKey, name: projectNameById.get(projectKey) ?? null },
          tasks: segmentTasks.map((t) => taskToOut(t, labelsByTask.get(t.id) ?? [])),
        })),
      };
    }),
  };
}
