/**
 * `@docket/api` — finance review routes for discount applications, awards, evidence, and credits.
 *
 * Thin composed entrypoint mounted at `/admin/discount-applications` in `routes/admin.ts`.
 * Re-exports all public Zod contracts and TypeScript types from `routes/admin-discount-routes/schemas`
 * and composes the read, decision, and award sub-routers while preserving Hono RPC route typing.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';

import { adminDiscountApplicationDecisionRoutes } from './admin-discount-routes/application-decision-routes';
import { adminDiscountApplicationReadRoutes } from './admin-discount-routes/application-read-routes';
import { adminDiscountAwardRoutes } from './admin-discount-routes/award-routes';

export {
  AdminCreditPreviewOut,
  AdminDiscountApplicationDetailOut,
  AdminDiscountApplicationOut,
  AdminDiscountApplicationPage,
  AdminDiscountApprovalOut,
  AdminDiscountApprovalPreviewOut,
  AdminDiscountAwardOut,
  DiscountApprovalBody,
  DiscountDecisionBody,
  DiscountRenewalBody,
} from './admin-discount-routes/schemas';

/** Finance discount router, mounted at `/admin/discount-applications`. */
export const adminDiscountRoutes = new Hono<AppEnv>()
  .route('/', adminDiscountApplicationReadRoutes)
  .route('/', adminDiscountApplicationDecisionRoutes)
  .route('/', adminDiscountAwardRoutes);
