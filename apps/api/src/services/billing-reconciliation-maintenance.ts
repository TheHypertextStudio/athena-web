/** Scheduled award expiry, reminder notices, and expired evidence retention. */
import type { BillingGateway } from '@docket/billing/contracts';
import type { BlobStore } from '@docket/blob-store';
import {
  billingDiscountApplication,
  billingDiscountApplicationEvent,
  billingDiscountAward,
  billingDiscountEvidence,
  type Database,
} from '@docket/db';
import { and, eq, inArray, isNull, lte } from 'drizzle-orm';

import { dispatchEssentialBillingNotice } from './billing-notifications';

/** One award whose provider discount removal failed and needs an operator alert. */
export interface FailedDiscountAwardRemoval {
  readonly awardId: string;
  readonly organizationId: string;
  readonly message: string;
}

/** Outcome of advancing due and expired discount awards. */
export interface AdvanceAwardsResult {
  readonly advanced: number;
  readonly failures: readonly FailedDiscountAwardRemoval[];
}

/** Delete private evidence whose post-decision retention period has ended. */
export async function purgeExpiredEvidence(
  database: Database,
  blob: BlobStore,
  now: Date,
): Promise<number> {
  const due = await database
    .select()
    .from(billingDiscountEvidence)
    .where(
      and(isNull(billingDiscountEvidence.deletedAt), lte(billingDiscountEvidence.deleteAfter, now)),
    );
  let deleted = 0;
  for (const evidence of due) {
    try {
      await blob.delete(evidence.blobKey);
      await database
        .update(billingDiscountEvidence)
        .set({ deletedAt: now })
        .where(eq(billingDiscountEvidence.id, evidence.id));
      deleted += 1;
    } catch {
      // The row remains due. The next scheduled pass retries the object deletion.
    }
  }
  return deleted;
}

/** Close applications whose customer review window ended and start evidence retention. */
export async function expireApplications(database: Database, now: Date): Promise<void> {
  const expired = await database
    .update(billingDiscountApplication)
    .set({
      status: 'expired',
      decisionReason: 'The 90-day application review window ended.',
      decidedAt: now,
    })
    .where(
      and(
        inArray(billingDiscountApplication.status, ['submitted', 'needs_information']),
        lte(billingDiscountApplication.expiresAt, now),
      ),
    )
    .returning({
      id: billingDiscountApplication.id,
      organizationId: billingDiscountApplication.organizationId,
    });
  for (const application of expired) {
    await Promise.all([
      database.insert(billingDiscountApplicationEvent).values({
        applicationId: application.id,
        type: 'expired',
        reason: 'The 90-day application review window ended.',
      }),
      database
        .update(billingDiscountEvidence)
        .set({ deleteAfter: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) })
        .where(eq(billingDiscountEvidence.applicationId, application.id)),
      dispatchEssentialBillingNotice(database, {
        organizationId: application.organizationId,
        idempotencyKey: `billing:discount-application:${application.id}:expired`,
        subject: 'Your discount application expired',
        text: 'The 90-day review window ended. You can submit a new application from Billing settings.',
      }).catch(() => undefined),
    ]);
  }
}

/** End unrenewed awards before their next standard-price renewal. */
export async function advanceAwards(
  database: Database,
  gateway: BillingGateway,
  now: Date,
): Promise<AdvanceAwardsResult> {
  let advanced = 0;
  const failures: FailedDiscountAwardRemoval[] = [];
  const removalThreshold = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const dueForReview = await database
    .select()
    .from(billingDiscountAward)
    .where(
      and(
        eq(billingDiscountAward.status, 'active'),
        lte(billingDiscountAward.reviewAt, removalThreshold),
      ),
    );
  for (const award of dueForReview) {
    await database
      .update(billingDiscountAward)
      .set({ status: 'ending' })
      .where(eq(billingDiscountAward.id, award.id));
    advanced += 1;
  }
  const expiredAwards = await database
    .select()
    .from(billingDiscountAward)
    .where(
      and(
        inArray(billingDiscountAward.status, ['scheduled', 'ending']),
        lte(billingDiscountAward.endsAt, now),
      ),
    );
  for (const award of expiredAwards) {
    try {
      await gateway.removeSubscriptionDiscount(
        award.organizationId,
        `discount-award:${award.id}:end`,
      );
      await database
        .update(billingDiscountAward)
        .set({ status: 'expired', providerDiscountId: null, providerSyncError: null })
        .where(eq(billingDiscountAward.id, award.id));
      await dispatchEssentialBillingNotice(database, {
        organizationId: award.organizationId,
        idempotencyKey: `billing:discount-award:${award.id}:expired`,
        subject: 'Your Docket Pro discount ended',
        text: 'The approved discount term ended. Standard Docket Pro pricing applies at the next renewal.',
      }).catch(() => undefined);
      advanced += 1;
    } catch (error) {
      failures.push({
        awardId: award.id,
        organizationId: award.organizationId,
        message: error instanceof Error ? error.message : 'Provider discount removal failed',
      });
    }
  }
  return { advanced, failures };
}

/** Send idempotent 30-day and 7-day eligibility review reminders. */
export async function sendAwardReviewReminders(database: Database, now: Date): Promise<void> {
  const awards = await database
    .select()
    .from(billingDiscountAward)
    .where(eq(billingDiscountAward.status, 'active'));
  for (const award of awards) {
    const days = Math.ceil((award.reviewAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
    const threshold = days <= 7 ? 7 : days <= 30 ? 30 : null;
    if (!threshold || days <= 0) continue;
    await dispatchEssentialBillingNotice(database, {
      organizationId: award.organizationId,
      idempotencyKey: `billing:discount-award:${award.id}:review-${String(threshold)}`,
      subject: `Your Docket Pro discount review is due in ${String(threshold)} days`,
      text: `Submit renewal evidence in Billing settings. Without an approved renewal, the current discount stays through this paid period and standard pricing begins at the next renewal.`,
      ...(threshold === 7 ? { urgent: true } : {}),
    }).catch(() => undefined);
  }
}
