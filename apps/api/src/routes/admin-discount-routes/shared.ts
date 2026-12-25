/**
 * `@docket/api` — shared serialization, loaders, and helpers for admin discount routes.
 *
 * Depends only on `routes/admin-discount-routes/schemas.ts`; provides tenant-checked loaders,
 * response mappers, price-key resolution, and evidence-deletion scheduling for sibling modules.
 */
import {
  DOCKET_PRO_MONTHLY_LOOKUP_KEY,
  DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
  type PaidPlanKey,
} from '@docket/billing/catalog';
import {
  billingDiscountApplication,
  type billingDiscountAward,
  billingDiscountEvidence,
  type billingDiscountProgram,
  db,
  organization,
} from '@docket/db';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';

import { env } from '../../env';
import { NotFoundError } from '../../error';
import { dispatchEssentialBillingNotice } from '../../services/billing-notifications';

import type { AdminDiscountApplicationOut, AdminDiscountAwardOut } from './schemas';

/** Discount application table row. */
export type DiscountApplicationRow = typeof billingDiscountApplication.$inferSelect;

/** Discount award table row. */
export type DiscountAwardRow = typeof billingDiscountAward.$inferSelect;

/** Discount program table row. */
export type DiscountProgramRow = typeof billingDiscountProgram.$inferSelect;

/** Organization table row. */
export type OrganizationRow = typeof organization.$inferSelect;

/** Loaded discount application joined to its owning organization. */
export interface LoadedDiscountApplication {
  /** Discount application record. */
  readonly application: DiscountApplicationRow;
  /** Owning organization record. */
  readonly org: OrganizationRow;
}

/** Input passed to {@link sendDiscountBillingNotice}. */
export interface DiscountBillingNoticeInput {
  /** Organization receiving the essential billing email. */
  readonly organizationId: string;
  /** Idempotency key deduplicating retries for the same transition. */
  readonly idempotencyKey: string;
  /** Email subject line. */
  readonly subject: string;
  /** Plain-text email body. */
  readonly text: string;
}

/** Add calendar months without turning a 12-month review into a fixed-day approximation. */
export function addUtcMonths(value: Date, months: number): Date {
  const result = new Date(value);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
}

/** Convert an application joined to its organization into the finance response. */
export function applicationOut(
  application: DiscountApplicationRow,
  org: Pick<OrganizationRow, 'name'>,
): z.input<typeof AdminDiscountApplicationOut> {
  return {
    id: application.id,
    organizationId: application.organizationId,
    organizationName: org.name,
    programKey: application.programKey,
    status: application.status,
    evidenceType: application.evidenceType,
    institutionalEmail: application.institutionalEmail,
    ein: application.ein,
    informationRequest: application.informationRequest,
    decisionReason: application.decisionReason,
    submittedAt: application.submittedAt.toISOString(),
  };
}

/** Convert an award into the finance response. */
export function awardOut(award: DiscountAwardRow): z.input<typeof AdminDiscountAwardOut> {
  return {
    id: award.id,
    organizationId: award.organizationId,
    applicationId: award.applicationId,
    programKey: award.programKey,
    percentOff: award.percentOff,
    status: award.status,
    startsAt: award.startsAt.toISOString(),
    endsAt: award.endsAt.toISOString(),
    reviewAt: award.reviewAt.toISOString(),
    reason: award.reason,
    providerCouponId: award.providerCouponId,
    providerDiscountId: award.providerDiscountId,
  };
}

/**
 * Load one application and its tenant without leaking cross-tenant evidence.
 *
 * @throws {NotFoundError} When no matching application exists.
 */
export async function loadApplication(applicationId: string): Promise<LoadedDiscountApplication> {
  const [row] = await db
    .select({ application: billingDiscountApplication, org: organization })
    .from(billingDiscountApplication)
    .innerJoin(organization, eq(organization.id, billingDiscountApplication.organizationId))
    .where(eq(billingDiscountApplication.id, applicationId))
    .limit(1);
  if (!row) throw new NotFoundError('Discount application not found');
  return row;
}

/** Mark private evidence for deletion 30 days after a final decision. */
export async function scheduleEvidenceDeletion(
  applicationId: string,
  decidedAt: Date,
): Promise<void> {
  await db
    .update(billingDiscountEvidence)
    .set({ deleteAfter: new Date(decidedAt.getTime() + 30 * 24 * 60 * 60 * 1000) })
    .where(eq(billingDiscountEvidence.applicationId, applicationId));
}

/** Resolve the Stripe price or lookup key for one paid Docket plan. */
export function resolvePlanPriceKey(planKey: PaidPlanKey): string {
  if (planKey === 'docket_teams') {
    return (
      env.STRIPE_PRICE_DOCKET_TEAMS ??
      env.DOCKET_PRICE_LOOKUP_DOCKET_TEAMS ??
      DOCKET_TEAMS_MONTHLY_LOOKUP_KEY
    );
  }
  return (
    env.STRIPE_PRICE_DOCKET_PRO ??
    env.DOCKET_PRICE_LOOKUP_DOCKET_PRO ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility for the former Docket Team configuration.
    env.STRIPE_PRICE_TEAM ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility for the former Docket Team configuration.
    env.DOCKET_PRICE_LOOKUP_TEAM ??
    DOCKET_PRO_MONTHLY_LOOKUP_KEY
  );
}

/** Resolve the Stripe price or lookup key used when creating a Docket Pro discount coupon. */
export function resolveProPriceKey(): string {
  return resolvePlanPriceKey('docket_pro');
}

/** Human-readable label for the public discount program. */
export function programDisplayName(programKey: 'student' | 'nonprofit'): string {
  return programKey === 'student' ? 'Student' : 'Nonprofit';
}

/** Dispatch an essential billing email without failing the already-committed admin action. */
export async function sendDiscountBillingNotice(input: DiscountBillingNoticeInput): Promise<void> {
  await dispatchEssentialBillingNotice(db, input).catch(() => undefined);
}
