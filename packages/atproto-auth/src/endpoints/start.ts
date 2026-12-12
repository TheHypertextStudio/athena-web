/**
 * `@docket/atproto-auth` — starting a flow: sign in from the sign-in page, link from settings, or
 * confirm a sensitive action. Each returns the authorization URL for the browser to visit; none
 * redirects on its own.
 */
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import * as z from 'zod';

import type { DidUser } from '../accounts';
import { type PluginRuntime, safeTarget } from '../flow';

/** The request body both start endpoints accept. */
const StartBody = z.object({
  handle: z.string().trim().min(1).max(512),
  callbackURL: z.string().optional(),
  errorCallbackURL: z.string().optional(),
});

/** The request body of the confirm endpoint: where to return, nothing about who. */
const ConfirmBody = z.object({
  callbackURL: z.string().optional(),
  errorCallbackURL: z.string().optional(),
});

/**
 * The sign-in, link and confirm start endpoints.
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
    confirmAtproto: createAuthEndpoint(
      '/atproto/confirm',
      { method: 'POST', body: ConfirmBody },
      async (ctx) => {
        // Step-up for an account whose identity is a DID: its server signs the person in again
        // (`prompt=login`) and the callback mints a fresh session for the same account.
        const session = await getSessionFromCtx(ctx);
        if (!session) throw new APIError('UNAUTHORIZED');
        const user = (await ctx.context.internalAdapter.findUserById(
          session.user.id,
        )) as DidUser | null;
        if (!user?.did) {
          throw new APIError('BAD_REQUEST', {
            code: 'ATPROTO_NO_IDENTITY',
            message: 'This account has no ATProto account.',
          });
        }
        const isTrusted = ctx.context.isTrustedOrigin.bind(ctx.context);
        const callbackURL = safeTarget(isTrusted, ctx.body.callbackURL, rt.defaultCallbackURL);
        const client = await rt.clientFor(ctx.context.internalAdapter, ctx.context.secret);
        const url = await rt.startAuthorization(
          client,
          user.did,
          {
            intent: 'confirm',
            callbackURL,
            errorCallbackURL: safeTarget(isTrusted, ctx.body.errorCallbackURL, callbackURL),
            userId: user.id,
          },
          'login',
        );
        // No `redirect: true`: the Better Auth client would send this tab to the server, and the
        // confirmation happens in a separate window so the action can retry here.
        return ctx.json({ url });
      },
    ),
  };
}
