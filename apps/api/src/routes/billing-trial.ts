/**
 * `@docket/api` — self-serve 14-day Docket Pro trial activation and entitlement helpers.
 */
import {
  PRODUCT_ENTITLEMENT_SOURCES,
  PRODUCT_ENTITLEMENT_STATUSES,
  PRODUCT_KEYS,
} from '@docket/billing/contracts';
import {
  db,
  organization,
  organizationBillingAccount,
  organizationProductEntitlement,
} from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError, SubscriptionExistsError } from '../error';

/** One paid product owned by an organization. */
export const BillingProductOut = z.object({
  productKey: z.enum(PRODUCT_KEYS),
  name: z.literal('Docket Pro'),
  status: z.enum(PRODUCT_ENTITLEMENT_STATUSES),
  source: z.enum(PRODUCT_ENTITLEMENT_SOURCES),
  trialEndsAt: z.string().nullable(),
  renewalDate: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  cancellationDate: z.string().nullable(),
  graceEndsAt: z.string().nullable(),
  providerObservedAt: z.string().nullable(),
});
/** Organization product response value. */
export type BillingProductOut = z.infer<typeof BillingProductOut>;

const DOCKET_PRO_TRIAL_DAYS = 14;
const DOCKET_PRO_TRIAL_MS = DOCKET_PRO_TRIAL_DAYS * 24 * 60 * 60 * 1000;

/** Map an organization entitlement row to {@link BillingProductOut}. */
export function toBillingProductOut(
  product: typeof organizationProductEntitlement.$inferSelect,
): z.input<typeof BillingProductOut> {
  return {
    productKey: BillingProductOut.shape.productKey.parse(product.productKey),
    name: 'Docket Pro' as const,
    status: product.status,
    source: product.source,
    trialEndsAt: product.trialEndsAt?.toISOString() ?? null,
    renewalDate: product.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: product.cancelAtPeriodEnd,
    cancellationDate: product.cancelAtPeriodEnd
      ? (product.currentPeriodEnd?.toISOString() ?? null)
      : null,
    graceEndsAt: product.graceEndsAt?.toISOString() ?? null,
    providerObservedAt: product.providerObservedAt?.toISOString() ?? null,
  };
}

function blocksTrialStart(
  entitlement: typeof organizationProductEntitlement.$inferSelect | undefined,
  now: Date,
): boolean {
  if (!entitlement) return false;
  if (entitlement.status === 'active' || entitlement.status === 'past_due') return true;
  if (entitlement.status === 'trialing') {
    return entitlement.trialEndsAt === null || entitlement.trialEndsAt > now;
  }
  return false;
}

/** True when an existing entitlement prevents opening a new Stripe checkout session. */
export function blocksCheckoutStart(
  entitlement:
    | Pick<typeof organizationProductEntitlement.$inferSelect, 'status' | 'source' | 'trialEndsAt'>
    | undefined,
  now: Date,
): boolean {
  if (!entitlement) return false;
  if (entitlement.status === 'active' || entitlement.status === 'past_due') return true;
  if (entitlement.status === 'trialing') {
    if (entitlement.source === 'complimentary') return false;
    return entitlement.trialEndsAt === null || entitlement.trialEndsAt > now;
  }
  return false;
}

/**
 * Activate a cardless 14-day Docket Pro trial for an eligible organization.
 *
 * @throws {NotFoundError} when the organization does not exist.
 * @throws {SubscriptionExistsError} when the organization has already used or started Docket Pro.
 */
export async function startOrganizationTrial(
  orgId: string,
  now: Date = new Date(),
): Promise<z.input<typeof BillingProductOut>> {
  const trialEndsAt = new Date(now.getTime() + DOCKET_PRO_TRIAL_MS);
  const inserted = await db.transaction(async (tx) => {
    const orgRows = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, orgId))
      .limit(1);
    if (!orgRows[0]) throw new NotFoundError('Organization not found');

    const [existingEntitlement] = await tx
      .select()
      .from(organizationProductEntitlement)
      .where(
        and(
          eq(organizationProductEntitlement.organizationId, orgId),
          eq(organizationProductEntitlement.productKey, 'docket_pro'),
        ),
      )
      .limit(1);
    const [billingAccount] = await tx
      .select({ trialConsumedAt: organizationBillingAccount.trialConsumedAt })
      .from(organizationBillingAccount)
      .where(eq(organizationBillingAccount.organizationId, orgId))
      .limit(1);

    if (billingAccount?.trialConsumedAt || blocksTrialStart(existingEntitlement, now)) {
      throw new SubscriptionExistsError('This organization has already used or started Docket Pro');
    }

    const [row] = await tx
      .insert(organizationProductEntitlement)
      .values({
        organizationId: orgId,
        productKey: 'docket_pro',
        status: 'trialing',
        source: 'complimentary',
        trialEndsAt,
        currentPeriodEnd: trialEndsAt,
        cancelAtPeriodEnd: true,
      })
      .onConflictDoUpdate({
        target: [
          organizationProductEntitlement.organizationId,
          organizationProductEntitlement.productKey,
        ],
        set: {
          status: 'trialing',
          source: 'complimentary',
          trialEndsAt,
          currentPeriodEnd: trialEndsAt,
          cancelAtPeriodEnd: true,
          canceledAt: null,
        },
      })
      .returning();
    if (!row) throw new Error('docket_pro trial insert returned no row');

    await tx
      .insert(organizationBillingAccount)
      .values({ organizationId: orgId, trialConsumedAt: now })
      .onConflictDoUpdate({
        target: organizationBillingAccount.organizationId,
        set: { trialConsumedAt: now },
      });

    return row;
  });
  return toBillingProductOut(inserted);
}
