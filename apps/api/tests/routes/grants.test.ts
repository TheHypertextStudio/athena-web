import { canActor } from '@docket/authz';
import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';

import type grantsRouter from '../../src/routes/grants';
import { appWithActor, getDb, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let grants!: typeof grantsRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  grants = (await import('../../src/routes/grants')).default;
});

const J = { 'content-type': 'application/json' };

describe('grants route — explicit allow and deny grants', () => {
  it('creates, lists, evaluates, and deletes an explicit deny grant', async () => {
    const { orgId, teamId } = await seedBaseOrg(db, schema, true);
    const [roleRow] = await db
      .insert(schema.role)
      .values({ organizationId: orgId, key: 'member', name: 'Member', capabilities: ['manage'] })
      .returning({ id: schema.role.id });
    const roleId = assertDefined(roleRow).id;
    const [actorRow] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Ada', roleId })
      .returning({ id: schema.actor.id });
    const actorId = assertDefined(actorRow).id;

    const app = appWithActor(grants, orgId, ['manage'], actorId);

    const allowRes = await app.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'actor',
        subjectId: actorId,
        resourceKind: 'organization',
        resourceId: orgId,
        capabilities: ['manage'],
        effect: 'allow',
      }),
    });
    expect(allowRes.status).toBe(201);

    const denyRes = await app.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'actor',
        subjectId: actorId,
        resourceKind: 'team',
        resourceId: teamId,
        capabilities: ['contribute'],
        effect: 'deny',
      }),
    });
    expect(denyRes.status).toBe(201);
    const createdDeny = (await denyRes.json()) as { id: string; effect: string };
    expect(createdDeny.effect).toBe('deny');

    const denied = await canActor(actorId, 'contribute', { kind: 'team', id: teamId, orgId }, db);
    expect(denied).toEqual({
      allow: false,
      effectiveCapability: null,
      reason: 'explicit_deny',
    });

    const listRes = await app.request('/');
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { items: { id: string; effect: string }[] };
    expect(listed.items.some((g) => g.id === createdDeny.id && g.effect === 'deny')).toBe(true);

    const delRes = await app.request(`/${createdDeny.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);

    const afterDelete = await canActor(
      actorId,
      'contribute',
      { kind: 'team', id: teamId, orgId },
      db,
    );
    expect(afterDelete.allow).toBe(true);
  });
});
