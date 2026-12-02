/**
 * `@docket/api` — admin billing, lifecycle-hold, partner-award, and exemption router (mounted at `/orgs`).
 *
 * Thin composed entrypoint assembling the billing diagnostics/reconciliation/trial-extension,
 * partner discount award, and lifecycle-hold/billing-exemption sub-routers while preserving
 * all Hono RPC inferred route types and public schema exports.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';

import { adminHoldsAndExemptionsRoutes } from './admin-billing-routes/holds-and-exemptions';
import { adminPartnerAwardRoutes } from './admin-billing-routes/partner-awards';
import { adminBillingStateRoutes } from './admin-billing-routes/state-and-trial';

export {
  AdminBillingReconciliationOut,
  AdminOrgBillingStateOut,
  PartnerDiscountAwardBody,
  PartnerDiscountPreviewBody,
  PartnerDiscountPreviewOut,
} from './admin-billing-routes/schemas';

/**
 * Sub-router for lifecycle-hold and billing-action routes (mounted at `/orgs`).
 * All routes require staff auth (enforced by the parent admin router's middleware).
 */
export const adminBillingRoutes = new Hono<AppEnv>()
  .route('/', adminBillingStateRoutes)
  .route('/', adminPartnerAwardRoutes)
  .route('/', adminHoldsAndExemptionsRoutes);
