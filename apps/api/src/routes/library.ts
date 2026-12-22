/**
 * `@docket/api` — one Library item, for the panel and page that open it.
 *
 * @remarks
 * Reads the live link or file instead of its search document, so a file opens as soon as it is
 * uploaded and nobody keeps seeing one they lost access to. Listing and searching the Library goes
 * through the workspace search routes.
 */
import { OrganizationId } from '@docket/identity-access/ids';
import { Hono } from 'hono';

import { readLibraryItem } from '../content/library-reader';
import type { AppEnv } from '../context';
import { LibraryItemOut, LibraryRef } from '../contracts/library';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zParam } from '../lib/validate';

const libraryParam = LibraryRef.pick({ kind: true, id: true });

/** Library items in the current workspace. */
const libraryRouter = new Hono<AppEnv>().get(
  '/:kind/:id',
  apiDoc({
    tag: 'Search',
    summary: 'Get a Library item',
    response: LibraryItemOut,
    description:
      'Return a link or file with where it is used and, for a file with readable text, how it begins. An item the caller cannot see is reported as not found.',
  }),
  zParam(libraryParam),
  async (c) => {
    const session = c.get('session');
    if (!session?.user) throw new AuthError();
    const { orgId } = c.get('actorCtx');
    const { kind, id } = c.req.valid('param');
    return ok(
      c,
      LibraryItemOut,
      await readLibraryItem(
        { kind: 'user', userId: session.user.id },
        { orgId: OrganizationId.parse(orgId), kind, id },
      ),
    );
  },
);

export default libraryRouter;
