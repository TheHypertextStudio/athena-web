/**
 * `@docket/api` — Zod contracts, path params, and internal preview types for admin discount routes.
 *
 * Leaf module under `routes/admin-discount-routes/`: defines public request/response schemas,
 * inferred types, and internal preview persistence shapes without importing sibling modules.
 */
import { BILLING_DISCOUNT_APPLICATION_STATUSES, BILLING_DISCOUNT_AWARD_STATUSES } from '@docket/db';
import { z } from 'zod';

import type {
  CreditNotePreview,
  RecurringInvoiceLine,
  Subscription,
} from '@docket/billing/contracts';
import type { billingDiscountAward } from '@docket/db';

/** Finance application queue row. */
export const AdminDiscountApplicationOut = z.object({
  id: z.string(),
  organizationId: z.string(),
  organizationName: z.string(),
  programKey: z.enum(['student', 'nonprofit']),
  status: z.enum(BILLING_DISCOUNT_APPLICATION_STATUSES),
  evidenceType: z.string().nullable(),
  institutionalEmail: z.string().nullable(),
  ein: z.string().nullable(),
  informationRequest: z.string().nullable(),
  decisionReason: z.string().nullable(),
  submittedAt: z.string(),
});
/** Finance application response value. */
export type AdminDiscountApplicationOut = z.infer<typeof AdminDiscountApplicationOut>;

/** Finance queue response. */
export const AdminDiscountApplicationPage = z.object({
  items: z.array(AdminDiscountApplicationOut),
  canDecide: z.boolean(),
});
/** Finance queue response value. */
export type AdminDiscountApplicationPage = z.infer<typeof AdminDiscountApplicationPage>;

/** Staff-visible private evidence metadata and customer decision history. */
export const AdminDiscountApplicationDetailOut = AdminDiscountApplicationOut.extend({
  evidence: z.array(
    z.object({
      id: z.string(),
      evidenceType: z.string(),
      fileName: z.string().nullable(),
      mimeType: z.string(),
      byteSize: z.number().int(),
      deletedAt: z.string().nullable(),
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      reason: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
/** Staff application detail response value. */
export type AdminDiscountApplicationDetailOut = z.infer<typeof AdminDiscountApplicationDetailOut>;

/** Tax-aware credit preview attached to an approval preview. */
export const AdminCreditPreviewOut = z.object({
  invoiceId: z.string(),
  currency: z.string(),
  baseAmount: z.number().int(),
  taxAmount: z.number().int(),
  totalAmount: z.number().int(),
  prePaymentAmount: z.number().int(),
  postPaymentAmount: z.number().int(),
  servicePeriodStartsAt: z.string(),
  servicePeriodEndsAt: z.string(),
});
/** Finance credit preview response value. */
export type AdminCreditPreviewOut = z.infer<typeof AdminCreditPreviewOut>;

/** Approval effect that finance must inspect before confirmation. */
export const AdminDiscountApprovalEffectOut = z.object({
  applicationId: z.string(),
  organizationId: z.string(),
  percentOff: z.number().int(),
  reviewMonths: z.number().int(),
  startsAt: z.string(),
  endsAt: z.string(),
  providerAction: z.enum([
    'attach_at_checkout',
    'apply_to_trial',
    'apply_to_subscription',
    'renew_existing',
  ]),
  credit: AdminCreditPreviewOut.nullable(),
});

/** Approval effect shown before finance confirms the decision. */
export const AdminDiscountApprovalPreviewOut = AdminDiscountApprovalEffectOut.extend({
  confirmation: z.string(),
});
/** Finance approval preview response value. */
export type AdminDiscountApprovalPreviewOut = z.infer<typeof AdminDiscountApprovalPreviewOut>;

/** Award created after provider confirmation. */
export const AdminDiscountAwardOut = z.object({
  id: z.string(),
  organizationId: z.string(),
  applicationId: z.string().nullable(),
  programKey: z.enum(['student', 'nonprofit']).nullable(),
  percentOff: z.number().int(),
  status: z.enum(BILLING_DISCOUNT_AWARD_STATUSES),
  startsAt: z.string(),
  endsAt: z.string(),
  reviewAt: z.string(),
  reason: z.string(),
  providerCouponId: z.string().nullable(),
  providerDiscountId: z.string().nullable(),
});
/** Finance award response value. */
export type AdminDiscountAwardOut = z.infer<typeof AdminDiscountAwardOut>;

/** Confirmed application and award pair. */
export const AdminDiscountApprovalOut = z.object({
  application: AdminDiscountApplicationOut,
  award: AdminDiscountAwardOut,
  credit: AdminCreditPreviewOut.nullable(),
});
/** Finance approval response value. */
export type AdminDiscountApprovalOut = z.infer<typeof AdminDiscountApprovalOut>;

/** Required rationale for every finance decision. */
export const DiscountDecisionBody = z
  .object({ reason: z.string().trim().min(1).max(2_000) })
  .strict();
/** Finance decision request value. */
export type DiscountDecisionBody = z.infer<typeof DiscountDecisionBody>;

/** Required preview confirmation and rationale for a finance approval. */
export const DiscountApprovalBody = DiscountDecisionBody.extend({
  confirmation: z.string().min(1),
}).strict();
/** Finance approval request value. */
export type DiscountApprovalBody = z.infer<typeof DiscountApprovalBody>;

/** Finance renewal rationale with a required new end date for private partner awards. */
export const DiscountRenewalBody = DiscountDecisionBody.extend({
  endsAt: z.iso.datetime().optional(),
}).strict();

/** Serialized recurring invoice line stored inside a confirmation preview snapshot. */
export const StoredRecurringInvoiceLine = z.object({
  invoiceId: z.string(),
  lineId: z.string(),
  invoiceStatus: z.enum(['open', 'paid']),
  currency: z.string(),
  recurringAmount: z.number().int(),
  periodStartsAt: z.string(),
  periodEndsAt: z.string(),
});

/** Serialized provider credit-note preview stored inside a confirmation preview snapshot. */
export const StoredCreditNotePreview = z.object({
  baseAmount: z.number().int(),
  taxAmount: z.number().int(),
  totalAmount: z.number().int(),
  prePaymentAmount: z.number().int(),
  postPaymentAmount: z.number().int(),
});

/** Persisted preview payload validated when finance confirms an approval. */
export const StoredApprovalPreview = z.object({
  applicationId: z.string(),
  organizationId: z.string(),
  output: AdminDiscountApprovalEffectOut,
  invoice: StoredRecurringInvoiceLine.nullable(),
  credit: StoredCreditNotePreview.nullable(),
  currentAwardId: z.string().nullable(),
  subscriptionFingerprint: z.string().nullable(),
  expiresAt: z.string(),
});

/** Application path parameter. */
export const applicationParam = z.object({ applicationId: z.string() });

/** Evidence path parameter. */
export const evidenceParam = z.object({ applicationId: z.string(), evidenceId: z.string() });

/** Award path parameter. */
export const awardParam = z.object({ awardId: z.string() });

/** Internal approval preview with the provider objects needed for confirmation. */
export interface ApprovalPreview {
  /** Public preview. */
  readonly output: z.input<typeof AdminDiscountApprovalEffectOut>;
  /** Current provider subscription, if one exists. */
  readonly subscription: Subscription | null;
  /** Invoice line used to calculate the credit. */
  readonly invoice: RecurringInvoiceLine | null;
  /** Provider-calculated credit values. */
  readonly credit: CreditNotePreview | null;
  /** Existing public award when this application is a renewal. */
  readonly currentAward: typeof billingDiscountAward.$inferSelect | null;
}
