/**
 * `@docket/api` — partner discount award sub-router for admin billing routes.
 *
 * Exposes `POST /:id/discount-awards/preview` and `POST /:id/discount-awards` (mounted under
 * `/orgs`) behind `requireStaffRole('finance')`, delegating preview/grant logic to
 * `partner-awards-service.ts`.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { requireStaffRole } from '../../permissions/staff-guard';
import { AdminDiscountAwardOut } from '../admin-discount-routes';
import { idParam, loadOrg } from '../admin-serializers';

import { createPartnerPreview, grantPartnerAward } from './partner-awards-service';
import {
  PartnerDiscountAwardBody,
  PartnerDiscountPreviewBody,
  PartnerDiscountPreviewOut,
} from './schemas';
import { partnerAwardOut } from './shared';

/** Sub-router for finance-gated partner discount preview and grant endpoints. */
export const adminPartnerAwardRoutes = new Hono<AppEnv>()
  .post(
    '/:id/discount-awards/preview',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Preview a private partner discount',
      response: PartnerDiscountPreviewOut,
      description:
        'Previews and freezes the provider action and tax-aware credit for fifteen minutes. Finance must pass the returned confirmation when granting the award.',
    }),
    zParam(idParam),
    zJson(PartnerDiscountPreviewBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      await loadOrg(id);
      return ok(c, PartnerDiscountPreviewOut, await createPartnerPreview(id, input));
    },
  )
  .post(
    '/:id/discount-awards',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Grant a private partner discount',
      response: AdminDiscountAwardOut,
      description:
        'Grants a private 1–90% partner award that ends within 24 months. The operation uses a product-scoped Stripe coupon, applies it to an existing subscription without proration, issues a tax-aware unused-period credit when needed, and refuses all stacking. A 100% or permanent grant must use the superadmin complimentary entitlement.',
    }),
    zParam(idParam),
    zJson(PartnerDiscountAwardBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      await loadOrg(id);
      const updated = await grantPartnerAward(id, staffUserId, input);
      return ok(c, AdminDiscountAwardOut, partnerAwardOut(updated));
    },
  );
