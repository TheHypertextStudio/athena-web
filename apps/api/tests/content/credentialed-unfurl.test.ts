import { eq } from 'drizzle-orm';
import type * as DbModule from '@docket/db';
import type { ResourceSearch } from '@docket/integrations';
import { beforeAll, describe, expect, it } from 'vitest';

import { formatMentionLink } from '../../src/contracts/mention';
import type { ConnectorGateway } from '../../src/content/connector-gateway';
import { createDrizzleMentionStorage } from '../../src/content/drizzle-mention-storage';
import { createMentionReconciler } from '../../src/content/reconcile-mentions';
import { currentActorForOrg, runWithActorScope } from '../../src/permissions/actor-scope';
import { getDb, one, seedBaseOrg, seedStatuses } from '../support/routes-harness';

let schema: typeof DbModule;
let db: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

async function seedSecondActor(orgId: string): Promise<string> {
  const user = one(
    await db
      .insert(schema.user)
      .values({
        email: `editor-${Math.random().toString(36).slice(2, 10)}@example.com`,
        name: 'Connected Editor',
      })
      .returning({ id: schema.user.id }),
  );
  const actor = one(
    await db
      .insert(schema.actor)
      .values({
        organizationId: orgId,
        userId: user.id,
        kind: 'human',
        displayName: 'Connected Editor',
        status: 'active',
      })
      .returning({ id: schema.actor.id }),
  );
  return actor.id;
}

describe('actor scope and eager credentialed unfurling on mention reconcile', () => {
  it('scopes currentActorForOrg strictly to the matching organization', () => {
    expect(currentActorForOrg('org_a')).toBeNull();
    runWithActorScope({ orgId: 'org_a', actorId: 'act_1' }, () => {
      expect(currentActorForOrg('org_a')).toBe('act_1');
      expect(currentActorForOrg('org_b')).toBeNull();
    });
    expect(currentActorForOrg('org_a')).toBeNull();
  });

  it('re-authorizes and resolves a credentialed link under the connected disclosing actor', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const connectedActorId = await seedSecondActor(orgId);
    const integrationRow = one(
      await db
        .insert(schema.integration)
        .values({
          organizationId: orgId,
          createdBy: connectedActorId,
          provider: 'drive',
          pattern: 'connector',
          roles: ['context'],
          status: 'connected',
          connection: {},
        })
        .returning({ id: schema.integration.id }),
    );
    const statusId = await seedStatuses(db, schema, orgId);
    const url = 'https://docs.google.com/document/d/eagerDoc1/edit';
    const project = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: orgId,
          createdBy: humanActorId,
          name: 'Connected mentions',
          description: `Spec: ${formatMentionLink('Eager Doc', url, { kind: 'external', url })}`,
          status: 'planned',
          statusId: statusId('project', 'planned'),
        })
        .returning({ id: schema.project.id }),
    );

    const search: ResourceSearch = {
      searchResources: () => Promise.resolve({ resources: [], truncated: false }),
      resolveResource: () =>
        Promise.resolve({
          provider: 'google_drive',
          externalId: 'eagerDoc1',
          resourceType: 'document',
          title: 'Resolved Eager Doc',
          url,
          mimeType: 'application/vnd.google-apps.document',
          ownerLabel: 'Connected Editor',
          modifiedAt: '2026-08-03T09:00:00.000Z',
        }),
    };
    const gateway: ConnectorGateway = {
      openResourceSearch: (actorId, provider) => {
        expect(actorId).toBe(connectedActorId);
        expect(provider).toBe('drive');
        return Promise.resolve({ ok: true, search });
      },
    };

    const reconciler = createMentionReconciler(createDrizzleMentionStorage({ gateway }));
    // Disconnected creator reconciles first: row stays pending without borrowing another token.
    await reconciler.reconcile(orgId, 'project', project.id, humanActorId);
    const beforeRows = await db
      .select()
      .from(schema.externalResource)
      .where(eq(schema.externalResource.canonicalKey, 'google_drive:eagerDoc1'));
    expect(beforeRows[0]?.unfurlStatus).toBe('pending');
    expect(beforeRows[0]?.title).toBeNull();

    // Connected editor saves the same prose: disclosing actor updates and resolves immediately.
    await reconciler.reconcile(orgId, 'project', project.id, connectedActorId);
    const afterRows = await db
      .select()
      .from(schema.externalResource)
      .where(eq(schema.externalResource.canonicalKey, 'google_drive:eagerDoc1'));
    expect(afterRows[0]?.createdBy).toBe(connectedActorId);
    expect(afterRows[0]?.sourceIntegrationId).toBe(integrationRow.id);
    expect(afterRows[0]?.unfurlStatus).toBe('ok');
    expect(afterRows[0]?.title).toBe('Resolved Eager Doc');
    expect(afterRows[0]?.ownerLabel).toBe('Connected Editor');
  });
});
