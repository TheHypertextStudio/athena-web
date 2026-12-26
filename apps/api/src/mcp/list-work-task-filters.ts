import { db, project, task, taskLabel } from '@docket/db';
import { and, eq, exists, or, sql, type SQL } from 'drizzle-orm';

import { resolveDescriptor } from './descriptors';

/** Match tasks belonging to a program directly or through their owning project. */
export function taskProgramCondition(programId: string): SQL | undefined {
  return or(
    eq(task.programId, programId),
    exists(
      db
        .select({ one: sql`1` })
        .from(project)
        .where(
          and(
            eq(project.id, task.projectId),
            eq(project.organizationId, task.organizationId),
            eq(project.programId, programId),
          ),
        ),
    ),
  );
}

/** The task predicate for a `label` filter, or nothing when none was given. */
export async function taskLabelCondition(
  orgId: string,
  label: string | undefined,
): Promise<SQL | undefined> {
  if (label === undefined) return undefined;
  const labelId = await resolveDescriptor(orgId, 'label', label, 'label');
  return exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .where(and(eq(taskLabel.taskId, task.id), eq(taskLabel.labelId, labelId))),
  );
}
