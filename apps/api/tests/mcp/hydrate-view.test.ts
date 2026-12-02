import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { hydrateView as HydrateView } from '../../src/mcp/resource-meta-hydrators';
import { getMigratedDb } from '../support/db';
import { seedStatuses } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hydrateView!: typeof HydrateView;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  hydrateView = (await import('../../src/mcp/resource-meta-hydrators')).hydrateView;
});

describe('hydrateView', () => {
  it('executes saved task views with bounded items, totalCount, and hasMore', async () => {
    const slug = `view-${Math.random().toString(36).slice(2, 10)}`;
    const [org] = await db
      .insert(schema.organization)
      .values({ name: 'View org', slug, lifecycleState: 'active' })
      .returning({ id: schema.organization.id });
    const orgId = assertDefined(org).id;
    const statusId = await seedStatuses(db, schema, orgId);

    const [roleRow] = await db
      .insert(schema.role)
      .values({ organizationId: orgId, key: 'owner', name: 'Owner', capabilities: ['manage'] })
      .returning({ id: schema.role.id });
    const [actorRow] = await db
      .insert(schema.actor)
      .values({
        organizationId: orgId,
        kind: 'human',
        displayName: 'Viewer',
        roleId: assertDefined(roleRow).id,
      })
      .returning({ id: schema.actor.id });
    const actorId = assertDefined(actorRow).id;

    await db.insert(schema.grant).values({
      organizationId: orgId,
      subjectKind: 'actor',
      subjectId: actorId,
      resourceKind: 'organization',
      resourceId: orgId,
      capabilities: ['manage'],
      effect: 'allow',
    });

    const [team] = await db
      .insert(schema.team)
      .values({ organizationId: orgId, name: 'Core', key: `V${slug.slice(-5)}` })
      .returning({ id: schema.team.id });
    const teamId = assertDefined(team).id;

    const [taskRow] = await db
      .insert(schema.task)
      .values({
        organizationId: orgId,
        teamId,
        title: 'Visible saved-view task',
        state: 'todo',
        statusId: statusId('task', 'todo'),
        visibility: 'public',
      })
      .returning({ id: schema.task.id });
    const taskId = assertDefined(taskRow).id;

    const [viewRow] = await db
      .insert(schema.savedView)
      .values({
        organizationId: orgId,
        name: 'All active tasks',
        scope: 'organization',
        target: 'task',
        context: { kind: 'organization' },
      })
      .returning({ id: schema.savedView.id });

    const result = (await hydrateView(orgId, assertDefined(viewRow).id, actorId)) as {
      id: string;
      name: string;
      items: { id: string }[];
      totalCount: number;
      hasMore: boolean;
    };

    expect(result.name).toBe('All active tasks');
    expect(result.totalCount).toBe(1);
    expect(result.hasMore).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual([taskId]);
  });
});
