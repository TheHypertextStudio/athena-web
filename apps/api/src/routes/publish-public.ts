/**
 * `@docket/api` — the anonymous brief read (mounted at `/v1/public`).
 *
 * @remarks
 * The only route in Docket that answers without a session, and it is deliberately mounted on
 * the root server **outside** the typed `/v1` app rather than inside it. The `/v1` app carries
 * `requireAuth` on `*`, which makes authentication opt-out for every route it contains; adding
 * a prefix exemption to that gate would weaken the one control that guarantees no `/v1` route is
 * accidentally public. Mounting outside means this router is structurally not in the
 * authenticated app at all — there is no exemption to get wrong, and the typed `AppType`
 * contract (and the public OpenAPI document generated from it) keeps its property that every
 * documented endpoint requires a session.
 *
 * It is a *read* of already-public data, and it is narrow: one path shape, no body, no
 * mutation, no enumeration. Everything it will serve was made public by a deliberate
 * `contribute`-gated act in the owning workspace, and every refusal is the same 404 so a visitor
 * cannot probe for what exists.
 *
 * @see {@link ./publish-brief} for the live projection and every refusal rule.
 */
import { PublicBriefOut } from '@docket/work/publish-contract';
import { Hono } from 'hono';
import { z } from 'zod';

import { attachmentStream } from '../content/attachment-stream';
import { documentMediaResponse } from '../content/document-media-stream';
import type { AppEnv } from '../context';
import { getContainer } from '../container';
import { NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { zParam, zQuery } from '../lib/validate';
import { loadPublicBrief, resolvePublication } from './publish-brief';
import { loadPublicBriefImage, loadPublicBriefMedia } from './publish-brief-media';
import { requireOptedBriefAttachment } from './publish-resources';

/** The workspace's own identity slug and the brief slug that identify one brief. */
const briefParam = z.object({ workspaceSlug: z.string(), slug: z.string() });

/** A shared-host brief plus one image referenced by its current description. */
const briefImageParam = briefParam.extend({ imageId: z.string() });

/** The brief slug alone, for a request whose `Host` already identifies the workspace. */
const domainBriefParam = z.object({ slug: z.string() });

/** A custom-domain brief plus one image referenced by its current description. */
const domainBriefImageParam = domainBriefParam.extend({ imageId: z.string() });

/** A shared-host brief plus one video or audio file in its current description. */
const briefMediaParam = briefParam.extend({ mediaId: z.string() });

/** A custom-domain brief plus one video or audio file in its current description. */
const domainBriefMediaParam = domainBriefParam.extend({ mediaId: z.string() });

/** A shared-host brief plus one explicitly opted-in attached file. */
const briefResourceParam = briefParam.extend({ attachmentId: z.string() });

/** A custom-domain brief plus one explicitly opted-in attached file. */
const domainBriefResourceParam = domainBriefParam.extend({ attachmentId: z.string() });

/**
 * The host the visitor's browser actually asked on.
 *
 * @remarks
 * Passed explicitly rather than read from this request's own `Host` header, because the reader
 * is a Next.js server component: by the time the request reaches the API it has been through a
 * reverse proxy that rewrote `Host` to the API's own name, so the API cannot observe the
 * visitor's host. Getting it wrong in the permissive direction would let a custom domain serve
 * another workspace's briefs, so it is required to be explicit, and omitting it means "Docket's
 * own host" rather than "any host".
 *
 * A hostname is not personal data, which is why it is acceptable in a query string.
 */
const briefQuery = z.object({ host: z.string().max(253).optional() });

/**
 * Deliberately uncacheable, including by shared caches. Every response here embeds two decisions
 * that can be revoked at any moment: that this record is published at all, and that this host may
 * serve this workspace. A cache stores the decision along with the bytes, so any positive TTL is
 * a window in which a withdrawn brief — or a brief on a domain that has just been released —
 * keeps being served to the public. That window was measured at 60 seconds before this header
 * existed, with all three entity types still answering 200 in a clean browser after being
 * unpublished.
 */
function noStore(c: { header: (name: string, value: string) => void }): void {
  c.header('Cache-Control', 'no-store');
}

/** Stream one authorized public brief image with revocation-safe response headers. */
async function publicImageResponse(
  locator: { host: string | undefined; workspaceSlug: string | undefined; slug: string },
  imageId: string,
): Promise<Response> {
  const image = await loadPublicBriefImage(locator, imageId);
  const bytes = await getContainer().blob.get(image.blobKey);
  if (!bytes) throw new NotFoundError('Brief not found');
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': image.mimeType,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

/** Stream one video or audio file a live brief shows, with ranges so a reader can seek. */
async function publicMediaResponse(
  locator: { host: string | undefined; workspaceSlug: string | undefined; slug: string },
  mediaId: string,
  rangeHeader: string | undefined,
): Promise<Response> {
  const media = await loadPublicBriefMedia(locator, mediaId);
  return documentMediaResponse(media, rangeHeader, 'no-store');
}

async function publicResourceResponse(
  locator: { host: string | undefined; workspaceSlug: string | undefined; slug: string },
  attachmentId: string,
  rangeHeader?: string,
): Promise<Response> {
  try {
    const resolved = await resolvePublication(locator);
    const row = await requireOptedBriefAttachment(resolved, attachmentId);
    const response = await attachmentStream(row, rangeHeader, false);
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    throw error;
  }
}

/** The public brief router: document, image, media, and opted-in resource reads. */
const publicBriefs = new Hono<AppEnv>()
  .get(
    '/briefs/domain/:slug/resources/:attachmentId',
    zParam(domainBriefResourceParam),
    zQuery(briefQuery),
    async (c) => {
      const { slug, attachmentId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      return publicResourceResponse(
        { host, workspaceSlug: undefined, slug },
        attachmentId,
        c.req.header('Range'),
      );
    },
  )
  .get(
    '/briefs/:workspaceSlug/:slug/resources/:attachmentId',
    zParam(briefResourceParam),
    zQuery(briefQuery),
    async (c) => {
      const { workspaceSlug, slug, attachmentId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      return publicResourceResponse(
        { host, workspaceSlug, slug },
        attachmentId,
        c.req.header('Range'),
      );
    },
  )
  .get(
    '/briefs/domain/:slug/images/:imageId',
    zParam(domainBriefImageParam),
    zQuery(briefQuery),
    async (c) => {
      const { slug, imageId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      return publicImageResponse({ host, workspaceSlug: undefined, slug }, imageId);
    },
  )
  .get(
    '/briefs/:workspaceSlug/:slug/images/:imageId',
    zParam(briefImageParam),
    zQuery(briefQuery),
    async (c) => {
      const { workspaceSlug, slug, imageId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      return publicImageResponse({ host, workspaceSlug, slug }, imageId);
    },
  )
  .get(
    '/briefs/domain/:slug/media/:mediaId',
    zParam(domainBriefMediaParam),
    zQuery(briefQuery),
    async (c) => {
      const { slug, mediaId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      const locator = { host, workspaceSlug: undefined, slug };
      return publicMediaResponse(locator, mediaId, c.req.header('Range'));
    },
  )
  .get(
    '/briefs/:workspaceSlug/:slug/media/:mediaId',
    zParam(briefMediaParam),
    zQuery(briefQuery),
    async (c) => {
      const { workspaceSlug, slug, mediaId } = c.req.valid('param');
      const { host } = c.req.valid('query');
      const locator = { host, workspaceSlug, slug };
      return publicMediaResponse(locator, mediaId, c.req.header('Range'));
    },
  )
  .get('/briefs/domain/:slug', zParam(domainBriefParam), zQuery(briefQuery), async (c) => {
    const { slug } = c.req.valid('param');
    const { host } = c.req.valid('query');
    const brief = await loadPublicBrief({ host, workspaceSlug: undefined, slug });
    noStore(c);
    return ok(c, PublicBriefOut, brief);
  })
  .get('/briefs/:workspaceSlug/:slug', zParam(briefParam), zQuery(briefQuery), async (c) => {
    const { workspaceSlug, slug } = c.req.valid('param');
    const { host } = c.req.valid('query');
    const brief = await loadPublicBrief({ host, workspaceSlug, slug });
    noStore(c);
    return ok(c, PublicBriefOut, brief);
  });

export default publicBriefs;
