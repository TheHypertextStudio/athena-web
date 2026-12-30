import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('a'.repeat(32)).toString('base64');
});

import { sealCredential } from '../../src/lib/credentials';
import {
  findSlackAgentIntegration,
  resolveSlackAgentInstall,
} from '../../src/lib/slack-agent-credential';
import { getDb, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

describe('slack-agent-credential', () => {
  it('returns null when org has no Slack integration and resolves a connected bot grant', async () => {
    const base = await seedBaseOrg(db, schema);
    await expect(findSlackAgentIntegration(base.orgId)).resolves.toBeNull();

    const [created] = await db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        externalAccountId: 'U_BOT_FALLBACK',
        connection: { externalWorkspaceId: 'T_CRED_1', appActorId: 'U_BOT_1' },
      })
      .returning();
    if (!created) throw new Error('expected integration row');

    const found = await findSlackAgentIntegration(base.orgId);
    expect(found?.id).toBe(created.id);

    await expect(resolveSlackAgentInstall(created)).resolves.toBeNull();

    const [user] = await db
      .insert(schema.user)
      .values({ name: 'Slack Owner', email: `slack-cred-${Date.now()}@example.test` })
      .returning({ id: schema.user.id });
    if (!user) throw new Error('expected user row');

    await db.insert(schema.account).values({
      userId: user.id,
      providerId: 'slack',
      accountId: 'bot:T_CRED_1',
      accessToken: sealCredential('xoxb-secret-token'),
      scope: 'chat:write,assistant:write',
    });

    const install = await resolveSlackAgentInstall(created);
    expect(install).toMatchObject({
      teamId: 'T_CRED_1',
      botUserId: 'U_BOT_1',
      botToken: 'xoxb-secret-token',
    });

    await expect(resolveSlackAgentInstall({ ...created, status: 'error' })).resolves.toBeNull();
    await expect(resolveSlackAgentInstall({ ...created, connection: {} })).resolves.toBeNull();
  });
});
