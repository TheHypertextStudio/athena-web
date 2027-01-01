/** `@docket/api` — choose which Initiative a Project is shown under. */
import { db, initiativeProject, project } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../error';
import { graphViewableKeys } from './access';
/** One person's choice of a Project's main Initiative. */
export interface MainInitiativeChoice {
  readonly orgId: string;
  readonly actorId: string;
  readonly projectId: string;
  /** Null takes the choice back. */
  readonly initiativeId: string | null;
}

/**
 * Save the choice. The Project keeps contributing to every Initiative it did before.
 *
 * @throws NotFoundError when the caller cannot see the Project or the Initiative, or the Project
 * does not contribute to the Initiative.
 */
export async function setMainInitiative({
  orgId,
  actorId,
  projectId,
  initiativeId,
}: MainInitiativeChoice): Promise<void> {
  const keys = await graphViewableKeys({ orgId, actorId }, [
    { id: projectId, kind: 'project' },
    ...(initiativeId === null ? [] : [{ id: initiativeId, kind: 'initiative' as const }]),
  ]);
  if (!keys.has(`project:${projectId}`)) throw new NotFoundError('Project not found');
  if (initiativeId !== null) {
    const [link] = await db
      .select({ initiativeId: initiativeProject.initiativeId })
      .from(initiativeProject)
      .where(
        and(
          eq(initiativeProject.organizationId, orgId),
          eq(initiativeProject.projectId, projectId),
          eq(initiativeProject.initiativeId, initiativeId),
        ),
      )
      .limit(1);
    if (!link || !keys.has(`initiative:${initiativeId}`)) {
      throw new NotFoundError('Initiative not found');
    }
  }
  const saved = await db
    .update(project)
    .set({ mainInitiativeId: initiativeId })
    .where(
      and(eq(project.id, projectId), eq(project.organizationId, orgId), isNull(project.archivedAt)),
    )
    .returning({ id: project.id });
  if (saved.length === 0) throw new NotFoundError('Project not found');
}
