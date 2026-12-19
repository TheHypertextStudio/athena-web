import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  exchangeStoredCode,
  isolatedProviderAuth,
  seedStoredAuthorizationCode,
} from './oauth-provider-handler.support';

const MCP = 'http://localhost:4000/mcp';

describe('Docket OAuth resource registry', () => {
  it('builds the auth context without the database and registers resources on first use', async () => {
    const { db, oauthResource, setDatabaseQueryObserver } = await import('@docket/db');
    const fixture = await seedStoredAuthorizationCode('resource-seed');
    await db.delete(oauthResource);
    const resourceQueries: string[] = [];
    setDatabaseQueryObserver((query) => {
      if (query.toLowerCase().includes('"oauth_resource"')) resourceQueries.push(query);
    });
    try {
      const isolatedAuth = isolatedProviderAuth({
        generateRefreshToken: async () => `resource-seed-refresh-${fixture.suffix}`,
        customAccessTokenClaims: () => ({}),
      });
      await isolatedAuth.$context;
      expect(resourceQueries).toEqual([]);

      const response = await exchangeStoredCode(isolatedAuth.handler, fixture);
      expect(response.status, await response.clone().text()).toBe(200);
    } finally {
      setDatabaseQueryObserver(undefined);
    }
    await expect(
      db
        .select({ identifier: oauthResource.identifier })
        .from(oauthResource)
        .where(eq(oauthResource.identifier, MCP)),
    ).resolves.toEqual([{ identifier: MCP }]);
  });

  it('registers resources again after a request that failed rolled back its own writes', async () => {
    const { db, oauthResource } = await import('@docket/db');
    const failing = await seedStoredAuthorizationCode('resource-seed-rollback');
    await db.delete(oauthResource);
    const isolatedAuth = isolatedProviderAuth({
      generateRefreshToken: () => Promise.reject(new Error('Injected refresh failure.')),
      customAccessTokenClaims: () => ({}),
    });
    const failed = await exchangeStoredCode(isolatedAuth.handler, failing);
    expect(failed.status).toBe(500);

    await db.delete(oauthResource);
    const fixture = await seedStoredAuthorizationCode('resource-seed-retry');
    const retried = await exchangeStoredCode(
      async (request) => (await import('../src/index')).auth.handler(request),
      fixture,
    );
    expect(retried.status, await retried.clone().text()).toBe(200);
  });
});
