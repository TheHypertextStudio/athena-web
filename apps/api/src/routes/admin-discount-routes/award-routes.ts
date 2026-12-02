/**
 * `@docket/api` — finance-only discount award renewal and revocation routes.
 *
 * Mounted on the root discount router in `routes/admin-discount-routes.ts`. Handles
 * `POST /awards/:awardId/renewals` and `POST /awards/:awardId/revocations`.
 */
import {
  billingDiscountApplication,
  billingDiscountApplicationEvent,
  billingDiscountAward,
  billingDiscountProgram,
  db,
} from '@docket/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';

import type { Subscription } from '@docket/billing/contracts';
import type { AppEnv } from '../../context';
import { getContainer } from '../../container';
import { ConflictError, NotFoundError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { requireStaffRole } from '../../permissions/staff-guard';
import { assertSubscriptionDiscountOwnership } from '../../services/billing-discount-ownership';
import { loadSingleCurrentSubscription } from '../../services/billing-provider-state';
import { audit } from '../admin-serializers';

import {
  AdminDiscountAwardOut,
  awardParam,
  DiscountDecisionBody,
  DiscountRenewalBody,
} from './schemas';
import {
  addUtcMonths,
  awardOut,
  type DiscountApplicationRow,
  type DiscountAwardRow,
  type DiscountProgramRow,
  scheduleEvidenceDeletion,
  sendDiscountBillingNotice,
} from './shared';

interface AwardRenewalContext {
  readonly award: DiscountAwardRow;
  readonly program: DiscountProgramRow | null;
  readonly renewal: DiscountApplicationRow | null;
}

interface EnsureProviderDiscountParams {
  readonly award: DiscountAwardRow;
  readonly subscription: Subscription | null;
  readonly renewalKey: string;
}

interface CommitAwardRenewalParams {
  readonly awardId: string;
  readonly organizationId: string;
  readonly renewal: DiscountApplicationRow | null;
  readonly subscriptionPresent: boolean;
  readonly endsAt: Date;
  readonly reason: string;
  readonly providerDiscountId: string | null;
  readonly staffUserId: string;
  readonly now: Date;
}

async function loadAwardRenewalContext(awardId: string): Promise<AwardRenewalContext> {
  const [current] = await db
    .select({ award: billingDiscountAward, program: billingDiscountProgram })
    .from(billingDiscountAward)
    .leftJoin(
      billingDiscountProgram,
      eq(billingDiscountProgram.key, billingDiscountAward.programKey),
    )
    .where(eq(billingDiscountAward.id, awardId))
    .limit(1);
  if (!current || !['active', 'ending'].includes(current.award.status)) {
    throw new ConflictError('Only a current award can be renewed');
  }
  if (!current.award.programKey) {
    return { award: current.award, program: current.program, renewal: null };
  }
  const [renewal] = await db
    .select()
    .from(billingDiscountApplication)
    .where(
      and(
        eq(billingDiscountApplication.organizationId, current.award.organizationId),
        eq(billingDiscountApplication.programKey, current.award.programKey),
        inArray(billingDiscountApplication.status, ['submitted', 'needs_information']),
      ),
    )
    .orderBy(desc(billingDiscountApplication.submittedAt))
    .limit(1);
  if (!renewal) {
    throw new ConflictError('Approve a current renewal application before extending the award');
  }
  return { award: current.award, program: current.program, renewal };
}

async function ensureRenewalProviderDiscount(
  params: EnsureProviderDiscountParams,
): Promise<string | null> {
  const { award, subscription, renewalKey } = params;
  const observedProviderDiscountId = assertSubscriptionDiscountOwnership(subscription, award);
  if (!subscription || observedProviderDiscountId) {
    return observedProviderDiscountId ?? award.providerDiscountId;
  }
  if (!award.providerCouponId) {
    throw new ConflictError(
      'The award has no confirmed Stripe coupon. Finance must reconcile it before renewal.',
      'billing_provider_sync_failed',
    );
  }
  const applied = await getContainer().billing.applySubscriptionDiscount({
    referenceId: award.organizationId,
    couponId: award.providerCouponId,
    idempotencyKey: `discount-award:${award.id}:renew:${renewalKey}`,
  });
  return applied.discountId;
}

function resolveRenewalEndDate(
  award: DiscountAwardRow,
  program: DiscountProgramRow | null,
  requestedEndsAt: string | undefined,
  now: Date,
): Date {
  if (award.programKey) {
    return addUtcMonths(award.endsAt, program?.reviewMonths ?? 12);
  }
  if (!requestedEndsAt) {
    throw new ConflictError('A private partner renewal requires a new end date');
  }
  const endsAt = new Date(requestedEndsAt);
  const latestPartnerEnd = addUtcMonths(now, 24);
  if (endsAt <= award.endsAt || endsAt > latestPartnerEnd) {
    throw new ConflictError(
      'A private partner renewal must extend the award and end within 24 months',
    );
  }
  return endsAt;
}

async function commitAwardRenewal(params: CommitAwardRenewalParams): Promise<DiscountAwardRow> {
  const {
    awardId,
    organizationId,
    renewal,
    subscriptionPresent,
    endsAt,
    reason,
    providerDiscountId,
    staffUserId,
    now,
  } = params;
  const updated = await db.transaction(async (tx) => {
    const [award] = await tx
      .update(billingDiscountAward)
      .set({
        status: subscriptionPresent ? 'active' : 'scheduled',
        endsAt,
        reviewAt: endsAt,
        reason,
        providerDiscountId,
      })
      .where(eq(billingDiscountAward.id, awardId))
      .returning();
    if (!award) throw new NotFoundError('Discount award not found');
    if (renewal) {
      await tx
        .update(billingDiscountApplication)
        .set({ status: 'approved', decisionReason: reason, decidedAt: now })
        .where(eq(billingDiscountApplication.id, renewal.id));
      await tx.insert(billingDiscountApplicationEvent).values({
        applicationId: renewal.id,
        type: 'approved',
        reason,
        staffUserId,
      });
    }
    return award;
  });
  if (renewal) await scheduleEvidenceDeletion(renewal.id, now);
  await audit(db, staffUserId, 'billing.discount_renewed', 'discount_award', awardId, {
    reason,
    endsAt: endsAt.toISOString(),
  });
  await sendDiscountBillingNotice({
    organizationId,
    idempotencyKey: `billing:discount-award:${awardId}:renew:${renewal?.id ?? endsAt.toISOString()}`,
    subject: 'Your Docket Pro discount was renewed',
    text: `Finance renewed the ${String(updated.percentOff)}% discount through ${endsAt.toISOString().slice(0, 10)}.`,
  });
  return updated;
}

async function revokeDiscountAward(
  awardId: string,
  reason: string,
  staffUserId: string,
): Promise<DiscountAwardRow> {
  const [award] = await db
    .select()
    .from(billingDiscountAward)
    .where(eq(billingDiscountAward.id, awardId))
    .limit(1);
  if (!award || !['scheduled', 'active', 'ending'].includes(award.status)) {
    throw new ConflictError('Only a current award can be revoked');
  }
  if (award.providerDiscountId || award.providerCouponId) {
    try {
      await getContainer().billing.removeSubscriptionDiscount(
        award.organizationId,
        `discount-award:${award.id}:revoke`,
      );
    } catch {
      throw new ConflictError(
        'Stripe did not confirm discount removal. Finance can retry this revocation.',
        'billing_provider_sync_failed',
      );
    }
  }
  const [updated] = await db
    .update(billingDiscountAward)
    .set({ status: 'revoked', reason })
    .where(eq(billingDiscountAward.id, award.id))
    .returning();
  if (!updated) throw new NotFoundError('Discount award not found');
  await audit(db, staffUserId, 'billing.discount_revoked', 'discount_award', award.id, {
    reason,
  });
  await sendDiscountBillingNotice({
    organizationId: award.organizationId,
    idempotencyKey: `billing:discount-award:${award.id}:revoked`,
    subject: 'Your Docket Pro discount was revoked',
    text: `Finance ended the discount: ${reason}`,
  });
  return updated;
}

/** Finance-only award renewal and revocation routes under `/admin/discount-applications`. */
export const adminDiscountAwardRoutes = new Hono<AppEnv>()
  .post(
    '/awards/:awardId/renewals',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Renew a discount award',
      response: AdminDiscountAwardOut,
      description:
        'Extends a current public-program award by its configured review term. The current Stripe coupon remains attached, so the customer sees no billing interruption.',
    }),
    zParam(awardParam),
    zJson(DiscountRenewalBody),
    async (c) => {
      const { awardId } = c.req.valid('param');
      const { endsAt: requestedEndsAt, reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const { award, program, renewal } = await loadAwardRenewalContext(awardId);
      const subscription = await loadSingleCurrentSubscription(
        getContainer().billing,
        award.organizationId,
      );
      const providerDiscountId = await ensureRenewalProviderDiscount({
        award,
        subscription,
        renewalKey: renewal?.id ?? requestedEndsAt ?? 'private',
      });
      const now = new Date();
      const endsAt = resolveRenewalEndDate(award, program, requestedEndsAt, now);
      const updated = await commitAwardRenewal({
        awardId,
        organizationId: award.organizationId,
        renewal,
        subscriptionPresent: Boolean(subscription),
        endsAt,
        reason,
        providerDiscountId,
        staffUserId,
        now,
      });
      return ok(c, AdminDiscountAwardOut, awardOut(updated));
    },
  )
  .post(
    '/awards/:awardId/revocations',
    requireStaffRole('finance'),
    apiDoc({
      tag: 'Admin',
      summary: 'Revoke a discount award',
      response: AdminDiscountAwardOut,
      description:
        'Removes the Stripe subscription discount first, then marks the local award revoked. A provider failure leaves the award active and returns a stable synchronization error.',
    }),
    zParam(awardParam),
    zJson(DiscountDecisionBody),
    async (c) => {
      const { awardId } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const updated = await revokeDiscountAward(awardId, reason, staffUserId);
      return ok(c, AdminDiscountAwardOut, awardOut(updated));
    },
  );
