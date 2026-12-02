/**
 * `@docket/api` — read and private evidence download routes for admin discount applications.
 *
 * Mounted on the root discount router in `routes/admin-discount-routes.ts`. Allows any
 * authenticated staff member to inspect the queue, application history, and evidence files.
 */
import {
  billingDiscountApplication,
  billingDiscountApplicationEvent,
  billingDiscountEvidence,
  db,
  organization,
} from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { getContainer } from '../../container';
import { NotFoundError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc, describeRoute } from '../../lib/openapi-route';
import { zParam } from '../../lib/validate';

import {
  AdminDiscountApplicationDetailOut,
  AdminDiscountApplicationPage,
  applicationParam,
  evidenceParam,
} from './schemas';
import { applicationOut, loadApplication } from './shared';

/** Staff read and private evidence routes for `/admin/discount-applications`. */
export const adminDiscountApplicationReadRoutes = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Admin',
      summary: 'List discount applications',
      response: AdminDiscountApplicationPage,
      description:
        'Lists submitted and needs-information applications for support visibility and finance review. This read does not grant revenue authority.',
    }),
    async (c) => {
      const { role } = c.get('staffCtx');
      const rows = await db
        .select({ application: billingDiscountApplication, org: organization })
        .from(billingDiscountApplication)
        .innerJoin(organization, eq(organization.id, billingDiscountApplication.organizationId))
        .where(inArray(billingDiscountApplication.status, ['submitted', 'needs_information']))
        .orderBy(billingDiscountApplication.submittedAt);
      return ok(c, AdminDiscountApplicationPage, {
        items: rows.map((row) => applicationOut(row.application, row.org)),
        canDecide: role === 'finance' || role === 'superadmin',
      });
    },
  )
  .get(
    '/:applicationId',
    apiDoc({
      tag: 'Admin',
      summary: 'Get discount application review detail',
      response: AdminDiscountApplicationDetailOut,
      description:
        'Returns the application, immutable decision history, and private evidence metadata. Staff downloads evidence through the authenticated evidence route, which never exposes its storage key.',
    }),
    zParam(applicationParam),
    async (c) => {
      const { applicationId } = c.req.valid('param');
      const { application, org } = await loadApplication(applicationId);
      const [evidence, events] = await Promise.all([
        db
          .select()
          .from(billingDiscountEvidence)
          .where(eq(billingDiscountEvidence.applicationId, application.id))
          .orderBy(billingDiscountEvidence.createdAt),
        db
          .select()
          .from(billingDiscountApplicationEvent)
          .where(eq(billingDiscountApplicationEvent.applicationId, application.id))
          .orderBy(billingDiscountApplicationEvent.createdAt),
      ]);
      return ok(c, AdminDiscountApplicationDetailOut, {
        ...applicationOut(application, org),
        evidence: evidence.map((item) => ({
          id: item.id,
          evidenceType: item.evidenceType,
          fileName: item.fileName,
          mimeType: item.mimeType,
          byteSize: item.byteSize,
          deletedAt: item.deletedAt?.toISOString() ?? null,
        })),
        events: events.map((event) => ({
          id: event.id,
          type: event.type,
          reason: event.reason,
          createdAt: event.createdAt.toISOString(),
        })),
      });
    },
  )
  .get(
    '/:applicationId/evidence/:evidenceId',
    describeRoute({
      tags: ['Admin'],
      summary: 'Download private discount evidence',
      description:
        'Streams private evidence only through the authenticated staff surface. The object-store key and URL remain server-only, and the response forbids browser caching.',
    }),
    zParam(evidenceParam),
    async (c) => {
      const { applicationId, evidenceId } = c.req.valid('param');
      const [evidence] = await db
        .select()
        .from(billingDiscountEvidence)
        .where(
          and(
            eq(billingDiscountEvidence.id, evidenceId),
            eq(billingDiscountEvidence.applicationId, applicationId),
          ),
        )
        .limit(1);
      if (!evidence || evidence.deletedAt) throw new NotFoundError('Evidence not found');
      const bytes = await getContainer().blob.get(evidence.blobKey);
      if (!bytes) throw new NotFoundError('Evidence file not found');
      return new Response(new Uint8Array(bytes), {
        headers: {
          'Content-Type': evidence.mimeType,
          'Content-Disposition': `attachment; filename="${evidence.fileName ?? 'evidence'}"`,
          'Cache-Control': 'private, no-store, max-age=0',
        },
      });
    },
  );
