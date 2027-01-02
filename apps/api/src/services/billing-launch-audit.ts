/** Read-only launch audit for Docket's durable billing mirror and Stripe ownership. */
import {
  isProductKey,
  PRODUCT_CAPABILITY_GRANTS,
  type BillingGateway,
  type ProductCapability,
} from '@docket/billing/contracts';
import {
  billingExemption,
  billingProviderSync,
  type Database,
  organization,
  organizationBillingAccount,
  organizationProductEntitlement,
} from '@docket/db';
import { and, eq, inArray, isNull, notLike } from 'drizzle-orm';

/** A machine-stable reason that blocks public billing enablement. */
export type BillingLaunchAuditProblemCode =
  | 'billing_account_missing'
  | 'provider_customer_count'
  | 'billing_customer_mismatch'
  | 'current_subscription_count'
  | 'subscription_customer_mismatch'
  | 'subscription_missing'
  | 'entitlement_missing'
  | 'entitlement_subscription_mismatch'
  | 'entitlement_status_mismatch'
  | 'entitlement_period_mismatch'
  | 'entitlement_cancellation_mismatch'
  | 'provider_sync_unresolved'
  | 'provider_query_failed'
  | 'single_subscription_redirect_unverified'
  | 'complimentary_exemption_missing'
  | 'complimentary_entitlement_missing'
  | 'complimentary_entitlement_inactive'
  | 'complimentary_product_invalid';

/** One actionable launch-audit finding. */
export interface BillingLaunchAuditProblem {
  /** Stable code for automation and runbook routing. */
  readonly code: BillingLaunchAuditProblemCode;
  /** Operator-facing explanation without provider secrets. */
  readonly message: string;
}

/** Provider and Docket ownership observed for one billed organization. */
export interface BillingLaunchAuditOrganization {
  /** Docket organization id. */
  readonly organizationId: string;
  /** Customer-facing organization name. */
  readonly organizationName: string;
  /** Durable Stripe customer id stored by Docket. */
  readonly billingCustomerId: string | null;
  /** Stripe customers carrying this organization reference. */
  readonly providerCustomerCount: number | null;
  /** Non-canceled Stripe subscriptions carrying this organization reference. */
  readonly currentSubscriptionCount: number | null;
  /** Every condition that must be resolved before Checkout can open. */
  readonly problems: readonly BillingLaunchAuditProblem[];
}

/** Complimentary Docket Pro state observed for one organization. */
export interface BillingLaunchAuditComplimentaryOrganization {
  /** Docket organization id. */
  readonly organizationId: string;
  /** Customer-facing organization name. */
  readonly organizationName: string;
  /** Current entitlement status, or null when the entitlement mirror is missing. */
  readonly status: 'trialing' | 'active' | 'past_due' | 'canceled' | null;
  /** Audited staff reason for the active exemption, or null when the grant row is missing. */
  readonly reason: string | null;
  /** Whether the active complimentary entitlement keeps shared work writable. */
  readonly sharedWorkWritable: boolean;
  /** Paid-module capabilities granted through the same Docket Pro catalog. */
  readonly capabilities: readonly ProductCapability[];
  /** Every mismatch that blocks launch. */
  readonly problems: readonly BillingLaunchAuditProblem[];
}

/** Verification status of Stripe's single-subscription redirect dashboard control. */
export interface BillingLaunchSingleSubscriptionRedirectControl {
  /** Whether an operator supplied a valid non-future verification timestamp. */
  readonly verified: boolean;
  /** Operator verification timestamp, or null when it is absent or invalid. */
  readonly verifiedAt: string | null;
  /** Blocking audit finding, or null when verified. */
  readonly problem: BillingLaunchAuditProblem | null;
}

/** Stripe account controls that cannot be read through the provider API. */
export interface BillingLaunchProviderControls {
  /** Dashboard control that redirects an existing subscriber away from a second Checkout. */
  readonly singleSubscriptionRedirect: BillingLaunchSingleSubscriptionRedirectControl;
}

/** Complete machine-readable billing enablement report. */
export interface BillingLaunchAuditReport {
  /** Stable report format version. */
  readonly schemaVersion: 2;
  /** ISO timestamp for the provider and database observations. */
  readonly generatedAt: string;
  /** True only when no organization has an unresolved finding. */
  readonly passed: boolean;
  /** Organizations included in the audit. */
  readonly organizationCount: number;
  /** Organizations with an active exemption or complimentary entitlement record. */
  readonly complimentaryOrganizationCount: number;
  /** Total actionable findings. */
  readonly unresolvedCount: number;
  /** Stripe account controls that cannot be read through the provider API. */
  readonly providerControls: BillingLaunchProviderControls;
  /** Per-organization evidence and findings. */
  readonly organizations: readonly BillingLaunchAuditOrganization[];
  /** Complimentary grant evidence and findings, kept separate from Stripe ownership checks. */
  readonly complimentaryOrganizations: readonly BillingLaunchAuditComplimentaryOrganization[];
}

/** Operator attestations for Stripe controls that Stripe does not expose through its API. */
export interface BillingLaunchAuditAttestations {
  /** Timestamp recorded after verifying Stripe's existing-subscriber Checkout redirect. */
  readonly singleSubscriptionRedirectVerifiedAt?: string;
}

/**
 * Compare every billed organization with Stripe without mutating either system.
 *
 * @param database - Docket database to inspect.
 * @param gateway - Stripe provider boundary used only for customer and subscription reads.
 * @param now - Stable observation timestamp written into the report.
 * @param attestations - Operator evidence for dashboard-only provider controls.
 * @returns A report whose `passed` value can gate billing enablement.
 */
export async function auditBillingLaunch(
  database: Database,
  gateway: BillingGateway,
  now: Date = new Date(),
  attestations: BillingLaunchAuditAttestations = {},
): Promise<BillingLaunchAuditReport> {
  const singleSubscriptionRedirect = evaluateSingleSubscriptionRedirect(attestations, now);
  const inputs = await loadBillingLaunchInputs(database);
  const organizationIds = collectBilledOrganizationIds(inputs);
  const rows: BillingLaunchAuditOrganization[] = [];
  for (const organizationId of organizationIds) {
    rows.push(await auditOrganization(organizationId, inputs, gateway));
  }
  const complimentaryRows = buildComplimentaryAuditRows(inputs);
  const unresolvedCount =
    rows.reduce((count, row) => count + row.problems.length, 0) +
    complimentaryRows.reduce((count, row) => count + row.problems.length, 0) +
    (singleSubscriptionRedirect.problem ? 1 : 0);
  return {
    schemaVersion: 2,
    generatedAt: now.toISOString(),
    passed: unresolvedCount === 0,
    organizationCount: rows.length,
    complimentaryOrganizationCount: complimentaryRows.length,
    unresolvedCount,
    providerControls: { singleSubscriptionRedirect },
    organizations: rows,
    complimentaryOrganizations: complimentaryRows,
  };
}

interface BillingLaunchAuditInputs {
  readonly accountByOrg: ReadonlyMap<string, typeof organizationBillingAccount.$inferSelect>;
  readonly providerAccounts: readonly (typeof organizationBillingAccount.$inferSelect)[];
  readonly entitlements: readonly (typeof organizationProductEntitlement.$inferSelect)[];
  readonly entitlementByOrg: ReadonlyMap<
    string,
    typeof organizationProductEntitlement.$inferSelect
  >;
  readonly organizationNameById: ReadonlyMap<string, string>;
  readonly complimentaryEntitlements: readonly (typeof organizationProductEntitlement.$inferSelect)[];
  readonly complimentaryEntitlementByOrg: ReadonlyMap<
    string,
    typeof organizationProductEntitlement.$inferSelect
  >;
  readonly activeExemptions: readonly (typeof billingExemption.$inferSelect)[];
  readonly activeExemptionByOrg: ReadonlyMap<string, typeof billingExemption.$inferSelect>;
  readonly unresolvedSyncs: readonly (typeof billingProviderSync.$inferSelect)[];
  readonly syncsByOrg: ReadonlyMap<string, readonly (typeof billingProviderSync.$inferSelect)[]>;
}

interface ProviderAuditObservation {
  readonly providerCustomerCount: number | null;
  readonly currentSubscriptionCount: number | null;
  readonly problems: readonly BillingLaunchAuditProblem[];
}

type ProviderSubscription = Awaited<ReturnType<BillingGateway['listSubscriptions']>>[number];
type EntitlementRow = typeof organizationProductEntitlement.$inferSelect;
type BillingAccountRow = typeof organizationBillingAccount.$inferSelect;

function evaluateSingleSubscriptionRedirect(
  attestations: BillingLaunchAuditAttestations,
  now: Date,
): BillingLaunchSingleSubscriptionRedirectControl {
  const redirectVerifiedAt = attestations.singleSubscriptionRedirectVerifiedAt;
  const parsed = redirectVerifiedAt ? new Date(redirectVerifiedAt) : null;
  const verified = parsed !== null && Number.isFinite(parsed.getTime()) && parsed <= now;
  return {
    verified,
    verifiedAt: verified ? parsed.toISOString() : null,
    problem: verified
      ? null
      : {
          code: 'single_subscription_redirect_unverified',
          message:
            'Stripe Checkout is not attested to redirect existing subscribers to the customer portal.',
        },
  };
}

async function loadBillingLaunchInputs(database: Database): Promise<BillingLaunchAuditInputs> {
  const [
    accounts,
    entitlements,
    complimentaryEntitlements,
    activeExemptions,
    unresolvedSyncs,
    organizations,
  ] = await Promise.all([
    database.select().from(organizationBillingAccount),
    database
      .select()
      .from(organizationProductEntitlement)
      .where(eq(organizationProductEntitlement.source, 'stripe')),
    database
      .select()
      .from(organizationProductEntitlement)
      .where(eq(organizationProductEntitlement.source, 'complimentary')),
    database.select().from(billingExemption).where(isNull(billingExemption.revokedAt)),
    database
      .select()
      .from(billingProviderSync)
      .where(
        and(
          inArray(billingProviderSync.status, ['pending', 'running', 'failed']),
          notLike(billingProviderSync.operation, 'preview\\_%'),
        ),
      ),
    database.select({ id: organization.id, name: organization.name }).from(organization),
  ]);
  return {
    accountByOrg: new Map(accounts.map((row) => [row.organizationId, row])),
    providerAccounts: accounts.filter((row) => row.stripeCustomerId !== null),
    entitlements,
    entitlementByOrg: new Map(entitlements.map((row) => [row.organizationId, row])),
    organizationNameById: new Map(organizations.map((row) => [row.id, row.name])),
    complimentaryEntitlements,
    complimentaryEntitlementByOrg: new Map(
      complimentaryEntitlements.map((row) => [row.organizationId, row]),
    ),
    activeExemptions,
    activeExemptionByOrg: new Map(activeExemptions.map((row) => [row.organizationId, row])),
    unresolvedSyncs,
    syncsByOrg: groupSyncsByOrganization(unresolvedSyncs),
  };
}

function groupSyncsByOrganization(
  syncs: readonly (typeof billingProviderSync.$inferSelect)[],
): Map<string, (typeof billingProviderSync.$inferSelect)[]> {
  const grouped = new Map<string, (typeof billingProviderSync.$inferSelect)[]>();
  for (const sync of syncs) {
    const existing = grouped.get(sync.organizationId);
    if (existing) existing.push(sync);
    else grouped.set(sync.organizationId, [sync]);
  }
  return grouped;
}

function collectBilledOrganizationIds(inputs: BillingLaunchAuditInputs): string[] {
  return [
    ...new Set([
      ...inputs.providerAccounts.map((row) => row.organizationId),
      ...inputs.entitlements.map((row) => row.organizationId),
      ...inputs.unresolvedSyncs.map((row) => row.organizationId),
    ]),
  ].sort();
}

async function auditOrganization(
  organizationId: string,
  inputs: BillingLaunchAuditInputs,
  gateway: BillingGateway,
): Promise<BillingLaunchAuditOrganization> {
  const account = inputs.accountByOrg.get(organizationId);
  const entitlement = inputs.entitlementByOrg.get(organizationId);
  const problems: BillingLaunchAuditProblem[] = [];
  if (entitlement && !account?.stripeCustomerId) {
    problems.push({
      code: 'billing_account_missing',
      message: 'A Stripe-backed entitlement has no durable provider customer.',
    });
  }
  for (const sync of inputs.syncsByOrg.get(organizationId) ?? []) {
    problems.push({
      code: 'provider_sync_unresolved',
      message: `${sync.operation} is ${sync.status}${sync.lastError ? `: ${sync.lastError}` : '.'}`,
    });
  }
  const observation = await auditProviderState(organizationId, account, entitlement, gateway);
  problems.push(...observation.problems);
  return {
    organizationId,
    organizationName: inputs.organizationNameById.get(organizationId) ?? 'Unknown organization',
    billingCustomerId: account?.stripeCustomerId ?? null,
    providerCustomerCount: observation.providerCustomerCount,
    currentSubscriptionCount: observation.currentSubscriptionCount,
    problems,
  };
}

async function auditProviderState(
  organizationId: string,
  account: BillingAccountRow | undefined,
  entitlement: EntitlementRow | undefined,
  gateway: BillingGateway,
): Promise<ProviderAuditObservation> {
  try {
    const [customers, subscriptions] = await Promise.all([
      gateway.listCustomers(organizationId),
      gateway.listSubscriptions(organizationId),
    ]);
    const current = subscriptions.filter((subscription) => subscription.status !== 'canceled');
    const problems = [
      ...compareCustomerOwnership(customers, account),
      ...compareSubscriptionOwnership(current, account, entitlement),
    ];
    return {
      providerCustomerCount: customers.length,
      currentSubscriptionCount: current.length,
      problems,
    };
  } catch (error) {
    return {
      providerCustomerCount: null,
      currentSubscriptionCount: null,
      problems: [
        {
          code: 'provider_query_failed',
          message:
            error instanceof Error
              ? `Stripe audit failed: ${error.message}`
              : 'Stripe audit failed with an unknown provider error.',
        },
      ],
    };
  }
}

function compareCustomerOwnership(
  customers: Awaited<ReturnType<BillingGateway['listCustomers']>>,
  account: BillingAccountRow | undefined,
): BillingLaunchAuditProblem[] {
  if (customers.length !== 1) {
    return [
      {
        code: 'provider_customer_count',
        message: `Stripe has ${String(customers.length)} customers carrying this organization reference; exactly one is required.`,
      },
    ];
  }
  if (account?.stripeCustomerId && customers[0]?.id !== account.stripeCustomerId) {
    return [
      {
        code: 'billing_customer_mismatch',
        message: 'The durable billing customer does not match the Stripe customer reference.',
      },
    ];
  }
  return [];
}

function compareSubscriptionOwnership(
  current: readonly ProviderSubscription[],
  account: BillingAccountRow | undefined,
  entitlement: EntitlementRow | undefined,
): BillingLaunchAuditProblem[] {
  const problems: BillingLaunchAuditProblem[] = [];
  if (current.length > 1) {
    problems.push({
      code: 'current_subscription_count',
      message: `Stripe has ${String(current.length)} current Docket Pro subscriptions; finance must resolve the duplicate.`,
    });
  }
  const subscription = current.length === 1 ? current[0] : undefined;
  if (
    subscription &&
    account?.stripeCustomerId &&
    subscription.customerId !== account.stripeCustomerId
  ) {
    problems.push({
      code: 'subscription_customer_mismatch',
      message: 'The current subscription belongs to a different Stripe customer.',
    });
  }
  problems.push(...compareSubscriptionMirror(subscription, entitlement));
  return problems;
}

function compareSubscriptionMirror(
  subscription: ProviderSubscription | undefined,
  entitlement: EntitlementRow | undefined,
): BillingLaunchAuditProblem[] {
  if (subscription && !entitlement) {
    return [
      {
        code: 'entitlement_missing',
        message: 'Stripe has a current subscription but Docket has no Stripe entitlement mirror.',
      },
    ];
  }
  if (!subscription && entitlement && entitlement.status !== 'canceled') {
    return [
      {
        code: 'subscription_missing',
        message: 'Docket grants current Stripe access but Stripe has no current subscription.',
      },
    ];
  }
  if (!subscription || !entitlement) return [];
  return compareMatchedSubscriptionFields(subscription, entitlement);
}

function compareMatchedSubscriptionFields(
  subscription: ProviderSubscription,
  entitlement: EntitlementRow,
): BillingLaunchAuditProblem[] {
  const problems: BillingLaunchAuditProblem[] = [];
  if (entitlement.stripeSubscriptionId !== subscription.id) {
    problems.push({
      code: 'entitlement_subscription_mismatch',
      message: 'The Docket entitlement points to a different Stripe subscription.',
    });
  }
  if (entitlement.status !== subscription.status) {
    problems.push({
      code: 'entitlement_status_mismatch',
      message: `Docket records ${entitlement.status} while Stripe records ${subscription.status}.`,
    });
  }
  if (!sameInstant(subscription.currentPeriodEnd, entitlement.currentPeriodEnd)) {
    problems.push({
      code: 'entitlement_period_mismatch',
      message: 'The Docket renewal boundary does not match the Stripe service period.',
    });
  }
  if (entitlement.cancelAtPeriodEnd !== (subscription.cancelAtPeriodEnd ?? false)) {
    problems.push({
      code: 'entitlement_cancellation_mismatch',
      message: 'The Docket cancellation mirror does not match Stripe.',
    });
  }
  return problems;
}

function buildComplimentaryAuditRows(
  inputs: BillingLaunchAuditInputs,
): BillingLaunchAuditComplimentaryOrganization[] {
  const organizationIds = [
    ...new Set([
      ...inputs.complimentaryEntitlements.map((row) => row.organizationId),
      ...inputs.activeExemptions.map((row) => row.organizationId),
    ]),
  ].sort();
  return organizationIds.map((organizationId) =>
    buildComplimentaryAuditRow(
      organizationId,
      inputs.organizationNameById.get(organizationId) ?? 'Unknown organization',
      inputs.complimentaryEntitlementByOrg.get(organizationId),
      inputs.activeExemptionByOrg.get(organizationId),
    ),
  );
}

function sameInstant(providerValue: string, storedValue: Date | null): boolean {
  return storedValue !== null && new Date(providerValue).getTime() === storedValue.getTime();
}

function buildComplimentaryAuditRow(
  organizationId: string,
  organizationName: string,
  entitlement: EntitlementRow | undefined,
  exemption: typeof billingExemption.$inferSelect | undefined,
): BillingLaunchAuditComplimentaryOrganization {
  const problems: BillingLaunchAuditProblem[] = [];
  if (entitlement && !exemption) {
    problems.push({
      code: 'complimentary_exemption_missing',
      message: 'A complimentary entitlement has no active audited exemption.',
    });
  }
  if (exemption && !entitlement) {
    problems.push({
      code: 'complimentary_entitlement_missing',
      message: 'An active billing exemption has no complimentary entitlement mirror.',
    });
  }
  if (entitlement && entitlement.status !== 'active') {
    problems.push({
      code: 'complimentary_entitlement_inactive',
      message: `The complimentary Docket Pro entitlement is ${entitlement.status}.`,
    });
  }
  const validProductKey =
    entitlement !== undefined && isProductKey(entitlement.productKey)
      ? entitlement.productKey
      : null;
  if (entitlement && validProductKey === null) {
    problems.push({
      code: 'complimentary_product_invalid',
      message: `The complimentary entitlement grants ${entitlement.productKey} instead of a recognized Docket product.`,
    });
  }
  const grantsPaidProduct = validProductKey !== null && entitlement?.status === 'active';
  return {
    organizationId,
    organizationName,
    status: entitlement?.status ?? null,
    reason: exemption?.reason ?? null,
    sharedWorkWritable: grantsPaidProduct,
    capabilities: grantsPaidProduct ? PRODUCT_CAPABILITY_GRANTS[validProductKey] : [],
    problems,
  };
}
