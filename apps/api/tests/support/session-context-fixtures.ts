/** A workspace with a claimed task and an Athena session, for the session context tests. */
import type * as DbModule from '@docket/db';

import type sessionContextRoutes from '../../src/routes/session-context-routes';
import { addMember, appWithSession, fakeSession, getDb, one, seedBaseOrg } from './routes-harness';

/** What a piece of work is addressed by. */
export interface WorkTarget {
  readonly kind: 'session' | 'claim';
  readonly id: string;
}

/** Shared work and private work in one workspace. */
export interface ContextWorld {
  readonly schema: typeof DbModule;
  readonly orgId: string;
  readonly taskId: string;
  /** Can change the task, and is the person Athena works for. */
  readonly ownerId: string;
  /** Can see the task and not change it. */
  readonly viewerId: string;
  /** Not a member of the workspace. */
  readonly outsiderId: string;
  /** The task as claimed from the work queue. */
  readonly claim: WorkTarget;
  /** The task as Athena is doing it for the owner. */
  readonly athena: WorkTarget;
}

/** Create a user who holds `capability` on the whole workspace. */
async function seedMember(
  schema: typeof DbModule,
  orgId: string,
  name: string,
  capability: 'view' | 'contribute',
): Promise<{ userId: string; actorId: string }> {
  const user = one(
    await schema.db
      .insert(schema.user)
      .values({ name, email: `${name}-${crypto.randomUUID()}@example.com` })
      .returning({ id: schema.user.id }),
  );
  const actorId = await addMember(schema.db, schema, orgId, user.id);
  await schema.db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'actor',
    subjectId: actorId,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: capability === 'view' ? ['view'] : ['view', 'contribute'],
    effect: 'allow',
    cascades: true,
  });
  return { userId: user.id, actorId };
}

/** Seed one task being worked on twice: by an outside agent, and by Athena. */
export async function seedContextWorld(): Promise<ContextWorld> {
  const schema = await getDb();
  const { orgId, teamId, statusId } = await seedBaseOrg(schema.db, schema);
  const owner = await seedMember(schema, orgId, 'Owner', 'contribute');
  const viewer = await seedMember(schema, orgId, 'Viewer', 'view');
  const other = await seedBaseOrg(schema.db, schema);
  const outsider = await seedMember(schema, other.orgId, 'Outsider', 'contribute');
  const task = one(
    await schema.db
      .insert(schema.task)
      .values({
        organizationId: orgId,
        teamId,
        title: 'Book the venue',
        state: 'in_progress',
        statusId: statusId('task', 'in_progress'),
        visibility: 'public',
      })
      .returning({ id: schema.task.id }),
  );
  const claim = one(
    await schema.db
      .insert(schema.workClaim)
      .values({
        organizationId: orgId,
        taskId: task.id,
        claimantActorId: owner.actorId,
        clientId: 'claude-code',
      })
      .returning({ id: schema.workClaim.id }),
  );
  const session = one(
    await schema.db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: owner.userId,
        contextOrganizationId: orgId,
        taskId: task.id,
        trigger: 'delegation',
        status: 'running',
        initiatorId: owner.actorId,
      })
      .returning({ id: schema.agentSession.id }),
  );
  return {
    schema,
    orgId,
    taskId: task.id,
    ownerId: owner.userId,
    viewerId: viewer.userId,
    outsiderId: outsider.userId,
    claim: { kind: 'claim', id: claim.id },
    athena: { kind: 'session', id: session.id },
  };
}

/** The context routes as one signed-in person calls them. */
export function contextClient(routes: typeof sessionContextRoutes, userId: string) {
  const app = appWithSession(routes, fakeSession(userId));
  return {
    read: (target: WorkTarget) => app.request(`/?kind=${target.kind}&id=${target.id}`),
    add: (target: WorkTarget, content: Record<string, unknown>) =>
      app.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target, content }),
      }),
    upload: (target: WorkTarget, file: File) => {
      const form = new FormData();
      form.set('kind', target.kind);
      form.set('id', target.id);
      form.set('file', file);
      return app.request('/files', { method: 'POST', body: form });
    },
    download: (itemId: string) => app.request(`/${itemId}/content`),
    save: (itemId: string) => app.request(`/${itemId}/attachment`, { method: 'PUT' }),
    remove: (itemId: string) => app.request(`/${itemId}`, { method: 'DELETE' }),
  };
}
