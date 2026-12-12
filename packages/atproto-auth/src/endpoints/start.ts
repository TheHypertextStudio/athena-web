/**
 * `@docket/atproto-auth` — starting a flow: sign in from the sign-in page, or link from settings.
 * Both return the authorization URL for the browser to visit; neither redirects on its own.
 */
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import * as z from 'zod';

import { type PluginRuntime, safeTarget } from '../flow';

/** The request body both start endpoints accept. */
const StartBody = z.object({
  handle: z.string().trim().min(1).max(512),
  callbackURL: z.string().optional(),
  errorCallbackURL: z.string().optional(),
});

/**
 * The sign-in and link start endpoints.
 *
 * @param rt - The shared plugin runtime.
 */
export function startEndpoints(rt: PluginRuntime) {
  return {
    signInAtproto: createAuthEndpoint(
      '/sign-in/atproto',
      { method: 'POST', body: StartBody },
      async (ctx) => {
        const isTrusted = ctx.context.isTrustedOrigin.bind(ctx.context);
        const client = await rt.clientFor(ctx.context.internalAdapter, ctx.context.secret);
        const url = await rt.startAuthorization(client, ctx.body.handle, {
          intent: 'sign-in',
          callbackURL: safeTarget(isTrusted, ctx.body.callbackURL, rt.defaultCallbackURL),
          errorCallbackURL: safeTarget(
            isTrusted,
            ctx.body.errorCallbackURL,
            rt.defaultErrorCallbackURL,
          ),
        });
        return ctx.json({ url, redirect: true });
      },
    ),
    linkAtproto: createAuthEndpoint(
      '/atproto/link',
      { method: 'POST', body: StartBody },
      async (ctx) => {
        const session = await getSessionFromCtx(ctx);
        if (!session) throw new APIError('UNAUTHORIZED');
        const isTrusted = ctx.context.isTrustedOrigin.bind(ctx.context);
        const callbackURL = safeTarget(isTrusted, ctx.body.callbackURL, rt.defaultCallbackURL);
        const client = await rt.clientFor(ctx.context.internalAdapter, ctx.context.secret);
        const url = await rt.startAuthorization(client, ctx.body.handle, {
          intent: 'link',
          callbackURL,
          errorCallbackURL: safeTarget(isTrusted, ctx.body.errorCallbackURL, callbackURL),
          userId: session.user.id,
        });
        return ctx.json({ url, redirect: true });
      },
    ),
  };
}
