/**
 * `@docket/atproto-auth` — the two documents ATProto servers fetch about the app: its client
 * metadata (whose URL is the `client_id`) and the public half of its signing key.
 */
import { createAuthEndpoint } from 'better-auth/api';

import { buildClientMetadata, CLIENT_METADATA_PATH, JWKS_PATH } from '../client';
import type { PluginRuntime } from '../flow';

/** Servers re-fetch these at most every ten minutes. */
const CACHE_CONTROL = 'public, max-age=600';

/**
 * The client metadata and JWKS endpoints.
 *
 * @param rt - The shared plugin runtime.
 */
export function metadataEndpoints(rt: PluginRuntime) {
  return {
    atprotoClientMetadata: createAuthEndpoint(CLIENT_METADATA_PATH, { method: 'GET' }, (ctx) => {
      ctx.setHeader('Cache-Control', CACHE_CONTROL);
      return Promise.resolve(ctx.json(buildClientMetadata(rt.options.client)));
    }),
    atprotoJwks: createAuthEndpoint(JWKS_PATH, { method: 'GET' }, async (ctx) => {
      const client = await rt.clientFor(ctx.context.internalAdapter, ctx.context.secret);
      ctx.setHeader('Cache-Control', CACHE_CONTROL);
      return ctx.json(client.jwks);
    }),
  };
}
