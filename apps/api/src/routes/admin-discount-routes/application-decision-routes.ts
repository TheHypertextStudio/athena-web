/**
 * `@docket/api` — finance decision routes for discount applications.
 *
 * Handles information requests, approval preview generation, confirmed approval execution,
 * and rejections. Requires the `finance` staff role on every endpoint.
 */
import { billingDiscountApplication, billingDiscountApplicationEvent, db } from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { ConflictError, NotFoundError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { requireStaffRole } from '../../permissions/staff-guard';
import { audit } from '../admin-serializers';

import {
  executeNewApproval,
  executeRenewalApproval,
  findExistingApproval,
} from './approval-execution';
import { loadApprovalPreview, previewApproval, storeApprovalPreview } from './approval-preview';
import {
  AdminDiscountApplicationOut,
  AdminDiscountApprovalOut,
  AdminDiscountApprovalPreviewOut,
  applicationParam,
  DiscountApprovalBody,
  DiscountDecisionBody,
} from './schemas';
import {
  applicationOut,
  loadApplication,
  scheduleEvidenceDeletion,
  sendDiscountBillingNotice,
} from './shared';

/** Finance-only application decision routes for `/admin/discount-applications`. */
export const adminDiscountApplicationDecisionRoutes = new Hono<AppEnv>()
  .post(
    '/:applicationId/information-requests',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Request discount information',
      response: AdminDiscountApplicationOut,
      description:
        'Returns an application to the customer with a required reason. Finance and superadmins may decide; support remains read-only.',
    }),
    zParam(applicationParam),
    zJson(DiscountDecisionBody),
    async (c) => {
      const { applicationId } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const { application, org } = await loadApplication(applicationId);
      if (application.status !== 'submitted') {
        throw new ConflictError(
          'Only a submitted application can request more information',
          'application_closed',
        );
      }
      const now = new Date();
      const [updated] = await db
        .update(billingDiscountApplication)
        .set({
          status: 'needs_information',
          informationRequest: reason,
          informationRequestedAt: now,
        })
        .where(eq(billingDiscountApplication.id, application.id))
        .returning();
      if (!updated) throw new NotFoundError('Discount application not found');
      await db.insert(billingDiscountApplicationEvent).values({
        applicationId: application.id,
        type: 'information_requested',
        reason,
        staffUserId,
      });
      await audit(
        db,
        staffUserId,
        'billing.discount_information_requested',
        'discount_application',
        application.id,
        { reason },
      );
      await sendDiscountBillingNotice({
        organizationId: application.organizationId,
        idempotencyKey: `billing:discount-application:${application.id}:information-requested`,
        subject: 'Your discount application needs information',
        text: `Finance requested more information: ${reason}`,
      });
      return ok(c, AdminDiscountApplicationOut, applicationOut(updated, org));
    },
  )
  .post(
    '/:applicationId/approval-previews',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Preview discount approval',
      response: AdminDiscountApprovalPreviewOut,
      description:
        'Previews the award dates and any tax-aware Stripe credit-note effect without changing the application, subscription, invoice, or entitlement.',
    }),
    zParam(applicationParam),
    async (c) => {
      const { applicationId } = c.req.valid('param');
      const { application } = await loadApplication(applicationId);
      if (application.status !== 'submitted') {
        throw new ConflictError(
          'Only a submitted application can be approved',
          'application_closed',
        );
      }
      const preview = await previewApproval(application);
      const confirmation = await storeApprovalPreview(preview);
      return ok(c, AdminDiscountApprovalPreviewOut, { ...preview.output, confirmation });
    },
  )
  .post(
    '/:applicationId/approvals',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Approve and apply a discount',
      response: AdminDiscountApprovalOut,
      description:
        'Creates a retryable provider operation, confirms the Stripe coupon and existing-subscription discount, issues the previously previewed credit when needed, and only then marks the customer application approved.',
    }),
    zParam(applicationParam),
    zJson(DiscountApprovalBody),
    async (c) => {
      const { applicationId } = c.req.valid('param');
      const { confirmation, reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const { application, org } = await loadApplication(applicationId);
      if (application.status === 'approved') {
        return ok(c, AdminDiscountApprovalOut, await findExistingApproval(application, org));
      }
      if (application.status !== 'submitted') {
        throw new ConflictError(
          'Only a submitted application can be approved',
          'application_closed',
        );
      }
      const now = new Date();
      const preview = await loadApprovalPreview(confirmation, application);
      const payload = preview.currentAward
        ? await executeRenewalApproval({
            application,
            org,
            preview,
            currentAward: preview.currentAward,
            reason,
            staffUserId,
            now,
          })
        : await executeNewApproval({ application, org, preview, reason, staffUserId, now });
      return ok(c, AdminDiscountApprovalOut, payload);
    },
  )
  .post(
    '/:applicationId/rejections',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Reject a discount application',
      response: AdminDiscountApplicationOut,
      description:
        'Rejects a submitted application with a required finance reason, records customer-visible history and operator audit, and schedules private evidence deletion in 30 days.',
    }),
    zParam(applicationParam),
    zJson(DiscountDecisionBody),
    async (c) => {
      const { applicationId } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const { application, org } = await loadApplication(applicationId);
      if (!['submitted', 'needs_information'].includes(application.status)) {
        throw new ConflictError(
          'This application already has a final decision',
          'already_answered',
        );
      }
      const now = new Date();
      const [updated] = await db
        .update(billingDiscountApplication)
        .set({ status: 'rejected', decisionReason: reason, decidedAt: now })
        .where(eq(billingDiscountApplication.id, application.id))
        .returning();
      if (!updated) throw new NotFoundError('Discount application not found');
      await db.insert(billingDiscountApplicationEvent).values({
        applicationId: application.id,
        type: 'rejected',
        reason,
        staffUserId,
      });
      await scheduleEvidenceDeletion(application.id, now);
      await audit(
        db,
        staffUserId,
        'billing.discount_rejected',
        'discount_application',
        application.id,
        { reason },
      );
      await sendDiscountBillingNotice({
        organizationId: application.organizationId,
        idempotencyKey: `billing:discount-application:${application.id}:rejected`,
        subject: 'Your discount application was not approved',
        text: `Finance completed its review: ${reason}`,
      });
      return ok(c, AdminDiscountApplicationOut, applicationOut(updated, org));
    },
  );
