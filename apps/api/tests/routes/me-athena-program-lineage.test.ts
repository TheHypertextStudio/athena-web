/** Athena's batched context labels follow Program access through the Project that owns a Task. */
import type * as DbModule from '@docket/db';
import { beforeAll, describe, expect, it } from 'vitest';

import type { resolveAthenaDisplays as ResolveAthenaDisplays } from '../../src/routes/me-athena-context';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let resolveAthenaDisplays!: typeof ResolveAthenaDisplays;

beforeAll(async () => {
  schema = await getDb();
  ({ resolveAthenaDisplays } = await import('../../src/routes/me-athena-context'));
});

describe("resolveAthenaDisplays for a Task inside a Program's Project", () => {
  it('names the Task for a person whose only access is a cascading Program grant', async () => {
    const { db } = schema;
    const { orgId, teamId, statusId } = await seedBaseOrg(db, schema);
    const user = one(
      await db
        .insert(schema.user)
        .values({ name: 'Program viewer', email: `program-viewer-${orgId}@example.com` })
        .returning({ id: schema.user.id }),
    );
    const viewer = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: orgId,
          kind: 'human',
          displayName: 'Program viewer',
          userId: user.id,
        })
        .returning({ id: schema.actor.id }),
    );
    const program = one(
      await db
        .insert(schema.program)
        .values({
          organizationId: orgId,
          name: 'Growth',
          status: 'active',
          statusId: statusId('program', 'active'),
        })
        .returning({ id: schema.program.id }),
    );
    const project = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: orgId,
          teamId,
          programId: program.id,
          name: 'Launch',
          status: 'active',
          statusId: statusId('project', 'active'),
        })
        .returning({ id: schema.project.id }),
    );
    const task = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: orgId,
          teamId,
          projectId: project.id,
          title: 'Ship the release',
          state: 'todo',
          statusId: statusId('task', 'todo'),
          visibility: 'private',
        })
        .returning({ id: schema.task.id }),
    );
    await db.insert(schema.grant).values({
      organizationId: orgId,
      subjectKind: 'actor',
      subjectId: viewer.id,
      resourceKind: 'program',
      resourceId: program.id,
      capabilities: ['view', 'contribute'],
      effect: 'allow',
      cascades: true,
    });

    const [display] = await resolveAthenaDisplays(user.id, [
      { workspaceId: orgId, source: { type: 'task', id: task.id } },
    ]);

    expect(display?.context).toEqual({
      workspaceId: orgId,
      source: { type: 'task', id: task.id, label: 'Ship the release' },
    });
  });
});
