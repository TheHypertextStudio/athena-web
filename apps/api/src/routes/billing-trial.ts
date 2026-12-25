/**
 * `@docket/api` — self-serve trial activation and paid-product entitlement helpers.
 */
import {
  DEFAULT_TRIAL_DAYS,
  getPaidPlan,
  getPlanForWorkspace,
  PAID_PLAN_CATALOG,
} from '@docket/billing/catalog';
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
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError, SubscriptionExistsError } from '../error';

/** One paid product owned by an organization. */
export const BillingProductOut = z.object({
  productKey: z.enum(PRODUCT_KEYS),
  name: z.enum([PAID_PLAN_CATALOG.docket_pro.name, PAID_PLAN_CATALOG.docket_teams.name]),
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

const TRIAL_MS = DEFAULT_TRIAL_DAYS * 24 * 60 * 60 * 1000;

/** Map an organization entitlement row to {@link BillingProductOut}. */
export function toBillingProductOut(
  product: typeof organizationProductEntitlement.$inferSelect,
): z.input<typeof BillingProductOut> {
  const productKey = BillingProductOut.shape.productKey.parse(product.productKey);
  return {
    productKey,
    name: getPaidPlan(productKey).name,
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
 * Activate a cardless 14-day trial for an eligible organization using its workspace SKU
 * (`docket_pro` for personal workspaces, `docket_teams` for shared organizations).
 *
 * @throws {NotFoundError} when the organization does not exist.
 * @throws {SubscriptionExistsError} when the organization has already used or started a paid plan.
 */
export async function startOrganizationTrial(
  orgId: string,
  now: Date = new Date(),
): Promise<z.input<typeof BillingProductOut>> {
  const trialEndsAt = new Date(now.getTime() + TRIAL_MS);
  const inserted = await db.transaction(async (tx) => {
    const orgRows = await tx
      .select({ id: organization.id, isPersonal: organization.isPersonal })
      .from(organization)
      .where(eq(organization.id, orgId))
      .limit(1);
    const org = orgRows[0];
    if (!org) throw new NotFoundError('Organization not found');
    const targetPlan = getPlanForWorkspace(org.isPersonal);

    const existingEntitlements = await tx
      .select()
      .from(organizationProductEntitlement)
      .where(
        and(
          eq(organizationProductEntitlement.organizationId, orgId),
          inArray(organizationProductEntitlement.productKey, [...PRODUCT_KEYS]),
        ),
      );
    const [billingAccount] = await tx
      .select({ trialConsumedAt: organizationBillingAccount.trialConsumedAt })
      .from(organizationBillingAccount)
      .where(eq(organizationBillingAccount.organizationId, orgId))
      .limit(1);

    if (
      billingAccount?.trialConsumedAt ||
      existingEntitlements.some((entitlement) => blocksTrialStart(entitlement, now))
    ) {
      throw new SubscriptionExistsError(
        `This organization has already used or started ${targetPlan.name}`,
      );
    }

    const [row] = await tx
      .insert(organizationProductEntitlement)
      .values({
        organizationId: orgId,
        productKey: targetPlan.key,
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
    if (!row) throw new Error(`${targetPlan.key} trial insert returned no row`);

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
