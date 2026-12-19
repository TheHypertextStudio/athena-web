/**
 * Registers Docket's two OAuth protected resources in the provider's `oauthResource` table.
 *
 * @remarks
 * Better Auth 1.7 answers `invalid_target` for any RFC 8707 resource without a registered row. The
 * provider's own `resources` option seeds those rows from `init`, which runs when the module loads,
 * and again on lookup inside whichever transaction is open. A Worker refuses I/O at load, and a
 * lookup's seed rolls back with its request while the provider still records it as done. Docket
 * writes the rows itself before every OAuth endpoint instead, outside any request transaction.
 * See https://github.com/better-auth/better-auth/issues/11725.
 */
import type { DBAdapter } from '@better-auth/core/db/adapter';
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';

import type { DocketOAuthResources } from './oauth-provider-types';

const OAUTH_RESOURCE_MODEL = 'oauthResource';

/** Test whether a request reaches an OAuth provider endpoint that resolves resources. */
function isOAuthEndpoint(path: string | undefined): boolean {
  return path?.startsWith('/oauth2/') === true;
}

/**
 * Insert any of Docket's resources that has no row yet.
 *
 * @param adapter - The database adapter outside any request transaction.
 * @param resources - The MCP and REST resource identifiers Docket issues tokens for.
 */
export async function registerDocketOAuthResources(
  adapter: DBAdapter,
  resources: DocketOAuthResources,
): Promise<void> {
  for (const identifier of [resources.mcpResource, resources.restResource]) {
    const where = [{ field: 'identifier', value: identifier }];
    if (await adapter.findOne({ model: OAUTH_RESOURCE_MODEL, where })) continue;
    const now = new Date();
    try {
      await adapter.create({
        model: OAUTH_RESOURCE_MODEL,
        data: {
          identifier,
          name: identifier,
          dpopBoundAccessTokensRequired: false,
          disabled: false,
          policyVersion: 1,
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (error) {
      // A concurrent request may have inserted the row first; only a still-missing row is a failure.
      if (!(await adapter.findOne({ model: OAUTH_RESOURCE_MODEL, where }))) throw error;
    }
  }
}

/**
 * Add a `before` hook that registers Docket's resources ahead of every OAuth provider endpoint.
 *
 * @param plugin - The OAuth provider plugin Docket composes.
 * @param resources - The MCP and REST resource identifiers Docket issues tokens for.
 */
export function registerResourcesBeforeOAuthEndpoints(
  plugin: BetterAuthPlugin,
  resources: DocketOAuthResources,
): void {
  const hooks = (plugin.hooks ??= {});
  const before = (hooks.before ??= []);
  before.unshift({
    matcher: (context) => isOAuthEndpoint(context.path),
    handler: createAuthMiddleware(async (ctx) => {
      await registerDocketOAuthResources(ctx.context.adapter, resources);
    }),
  });
}
