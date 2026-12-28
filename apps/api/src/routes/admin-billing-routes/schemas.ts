/**
 * `@docket/api` — Zod request, response, and persistence schemas for admin billing routes.
 *
 * Leaf module under `routes/admin-billing-routes/`: defines the public DTO contracts
 * re-exported by `admin-billing-routes.ts` and shared by the state, partner-award, and
 * service submodules without importing any sibling route or service module.
 */
import { z } from 'zod';

import { AdminCreditPreviewOut, AdminDiscountAwardOut } from '../admin-discount-routes';

const PartnerDiscountAwardFields = z.object({
  percentOff: z.number().int().min(1).max(90),
  endsAt: z.iso.datetime(),
  reason: z.string().trim().min(1).max(2_000),
});

/** Named input shape for partner award date refinement (avoids inline parameter types). */
type PartnerAwardDateInput = Readonly<z.infer<typeof PartnerDiscountAwardFields>>;

/** Enforce that partner discount awards expire strictly in the future and within 24 months. */
function validatePartnerAwardDates(value: PartnerAwardDateInput, ctx: z.RefinementCtx): void {
  const now = new Date();
  const endsAt = new Date(value.endsAt);
  const latest = new Date(now);
  latest.setUTCMonth(latest.getUTCMonth() + 24);
  if (endsAt <= now || endsAt > latest) {
    ctx.addIssue({
      code: 'custom',
      path: ['endsAt'],
      message: 'Partner awards must end within 24 months.',
    });
  }
}

/** Private partner award preview request. */
export const PartnerDiscountPreviewBody =
  PartnerDiscountAwardFields.superRefine(validatePartnerAwardDates);

/** Private partner award request. A free or permanent grant must use complimentary Pro instead. */
export const PartnerDiscountAwardBody = PartnerDiscountAwardFields.extend({
  confirmation: z.string().min(1),
}).superRefine(validatePartnerAwardDates);

/** Private partner award request value. */
export type PartnerDiscountAwardBody = z.infer<typeof PartnerDiscountAwardBody>;

/** Provider and credit effects that finance must confirm for a partner award. */
export const PartnerDiscountPreviewOut = z.object({
  organizationId: z.string(),
  percentOff: z.number().int(),
  endsAt: z.string(),
  providerAction: z.enum(['attach_at_checkout', 'apply_to_trial', 'apply_to_subscription']),
  credit: AdminCreditPreviewOut.nullable(),
  confirmation: z.string(),
});

/** Result of one safe provider reconciliation pass triggered by finance. */
export const AdminBillingReconciliationOut = z.object({
  accounts: z.number().int().nonnegative(),
  repaired: z.number().int().nonnegative(),
  alerts: z.number().int().nonnegative(),
  awardsAdvanced: z.number().int().nonnegative(),
  evidenceDeleted: z.number().int().nonnegative(),
});

/** Frozen partner award preview payload stored in `billing_provider_sync` for confirmation. */
export const StoredPartnerPreview = z.object({
  organizationId: z.string(),
  input: PartnerDiscountPreviewBody,
  invoice: z
    .object({
      invoiceId: z.string(),
      lineId: z.string(),
      invoiceStatus: z.enum(['open', 'paid']),
      currency: z.string(),
      recurringAmount: z.number().int(),
      periodStartsAt: z.string(),
      periodEndsAt: z.string(),
    })
    .nullable(),
  credit: z
    .object({
      baseAmount: z.number().int(),
      taxAmount: z.number().int(),
      totalAmount: z.number().int(),
      prePaymentAmount: z.number().int(),
      postPaymentAmount: z.number().int(),
    })
    .nullable(),
  subscriptionFingerprint: z.string().nullable(),
  expiresAt: z.string(),
});

/** Parsed value of a stored partner award preview payload. */
export type StoredPartnerPreviewData = z.infer<typeof StoredPartnerPreview>;

/** Staff billing diagnostics for one organization. */
export const AdminOrgBillingStateOut = z.object({
  permissions: z.object({
    manageDiscounts: z.boolean(),
    manageComplimentary: z.boolean(),
  }),
  customer: z
    .object({
      stripeCustomerId: z.string().nullable(),
      billingCountry: z.string().nullable(),
      countryVerifiedAt: z.string().nullable(),
      trialConsumedAt: z.string().nullable(),
    })
    .nullable(),
  entitlement: z
    .object({
      source: z.enum(['stripe', 'complimentary']),
      status: z.enum(['trialing', 'active', 'past_due', 'canceled']),
      stripeSubscriptionId: z.string().nullable(),
      currentPeriodEnd: z.string().nullable(),
      graceEndsAt: z.string().nullable(),
      cancelAtPeriodEnd: z.boolean(),
      providerObservedAt: z.string().nullable(),
    })
    .nullable(),
  reconciliation: z
    .object({
      status: z.enum(['pending', 'running', 'succeeded', 'failed']),
      lastError: z.string().nullable(),
      updatedAt: z.string(),
    })
    .nullable(),
  application: z
    .object({
      id: z.string(),
      programKey: z.enum(['student', 'nonprofit']),
      status: z.string(),
      submittedAt: z.string(),
    })
    .nullable(),
  award: AdminDiscountAwardOut.nullable(),
  credit: z
    .object({
      status: z.string(),
      currency: z.string(),
      totalAmount: z.number().int(),
      providerCreditNoteId: z.string().nullable(),
    })
    .nullable(),
});

/** Staff billing diagnostics response value. */
export type AdminOrgBillingStateOut = z.infer<typeof AdminOrgBillingStateOut>;
