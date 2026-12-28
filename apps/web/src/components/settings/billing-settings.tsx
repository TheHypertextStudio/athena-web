'use client';

import {
  formatUsdCents,
  getPaidPlan,
  getPlanForWorkspace,
  type PaidPlanKey,
} from '@docket/billing/catalog';
import { InlineBanner } from '@docket/ui/components';
import { Button, Skeleton } from '@docket/ui/primitives';
import { type JSX, type RefObject, useEffect, useRef, useState } from 'react';

import Link from '@/components/docket-link';
import { QueryLoadFailure } from '@/components/feedback';
import { SectionHeader } from '@/components/settings/section-header';
import { BillingDiscountsSection } from '@/components/settings/billing-discounts-section';
import { WorkspaceDataExportCard } from '@/components/settings/workspace-data-export-card';
import { useAppLocation } from '@/lib/app-location';
import { useAppRouter } from '@/lib/interactions/navigation';
import { safeSameOriginPath } from '@/lib/auth-navigation';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

/** One product record returned by the organization billing API. */
interface BillingProduct {
  readonly productKey: PaidPlanKey;
  readonly name: string;
  readonly status: 'trialing' | 'active' | 'past_due' | 'canceled';
  readonly source: 'stripe' | 'complimentary';
  readonly trialEndsAt: string | null;
  readonly renewalDate: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly cancellationDate: string | null;
  readonly graceEndsAt: string | null;
  readonly providerObservedAt: string | null;
}

interface BillingListPrice {
  readonly amount: number;
  readonly currency: 'usd';
  readonly interval: 'month';
}

interface BillingEffectiveDiscount {
  readonly percentOff: number;
  readonly status: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly reviewAt: string;
}

interface BillingIssuedCredit {
  readonly currency: string;
  readonly amount: number;
  readonly issuedAt: string;
}

/** Organization billing state used by this settings surface. */
interface BillingSummary {
  readonly organizationId: string;
  readonly checkoutEnabled: boolean;
  readonly listPrice: BillingListPrice;
  readonly accessMode: 'writable' | 'read_only';
  readonly products: BillingProduct[];
  readonly canManageBilling: boolean;
  readonly effectiveDiscount: BillingEffectiveDiscount | null;
  readonly applicationStatus: string | null;
  readonly issuedCredit: BillingIssuedCredit | null;
}

/** Props for {@link BillingSettings}. */
export interface BillingSettingsProps {
  /** The organization whose products are shown and managed. */
  readonly orgId: string;
  /** Whether baseline Docket remains writable after Pro ends. */
  readonly isPersonal: boolean;
}

interface BillingUpgradeBannerProps {
  readonly upgradePrompted: boolean;
  readonly canManageBilling: boolean;
  readonly complimentary: boolean;
  readonly planName: string;
}

interface SubmittedTimeReportsCardProps {
  readonly orgId: string;
  readonly isPersonal: boolean;
}

interface BillingStatusDetailsProps {
  readonly product: BillingProduct | undefined;
  readonly targetPlanName: string;
  readonly complimentary: boolean;
  readonly isPersonal: boolean;
  readonly effectiveDiscount: BillingSummary['effectiveDiscount'];
}

interface BillingPlanActionProps {
  readonly summary: BillingSummary;
  readonly product: BillingProduct | undefined;
  readonly targetPlanName: string;
  readonly complimentary: boolean;
  readonly canOpenPortal: boolean;
  readonly pending: boolean;
  readonly actionButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onTrigger: () => void;
}

interface BillingPlanCardProps {
  readonly summary: BillingSummary;
  readonly isPersonal: boolean;
  readonly pending: boolean;
  readonly actionButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onTrigger: () => void;
}

/** Format an ISO date for customer-facing billing copy. */
function formatDate(value: string | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

/** Format a currency-minor-unit price from the canonical catalog helper. */
function formatPrice(amount: number, currency: string): string {
  if (currency.toLowerCase() === 'usd') return formatUsdCents(amount);
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: currency.toUpperCase(),
    maximumFractionDigits: 0,
  }).format(amount / 100);
}

/** Format the active subscription's recurring price label using canonical plan metadata. */
function formatPlanPriceLine(
  productKey: PaidPlanKey,
  listPrice: BillingSummary['listPrice'],
): string {
  const plan = getPaidPlan(productKey);
  const price = formatPrice(listPrice.amount, listPrice.currency);
  if (plan.listPrice.isStartingAt && plan.includedMembers !== null) {
    return `From ${price} USD per month for up to ${String(plan.includedMembers)} people, plus tax where required`;
  }
  return `${price} USD per organization each month, plus tax where required`;
}

/** Preserve a product action across Billing and hosted Checkout without accepting another origin. */
function checkoutReturnPath(): string {
  const requested = new URLSearchParams(window.location.search).get('returnTo');
  return safeSameOriginPath(requested) ?? `${window.location.pathname}${window.location.search}`;
}

/** Literal label for the customer's current billing state. */
function statusLabel(
  product: BillingProduct | undefined,
  accessMode: BillingSummary['accessMode'],
): string {
  if (!product) return accessMode === 'read_only' ? 'Read-only' : 'Free';
  if (product.source === 'complimentary' && product.status === 'active') return 'Complimentary';
  if (product.cancelAtPeriodEnd) return 'Cancellation scheduled';
  switch (product.status) {
    case 'trialing':
      return 'Trialing';
    case 'active':
      return 'Active';
    case 'past_due':
      return accessMode === 'read_only' ? 'Read-only' : 'Payment past due';
    case 'canceled':
      return 'Read-only';
  }
}

function useUpgradePromptFocus(billingLoaded: unknown) {
  const { pathname, searchParams } = useAppLocation();
  const router = useAppRouter();
  const upgradeRequested = searchParams.get('upgrade') === '1';
  const [upgradePrompted, setUpgradePrompted] = useState(upgradeRequested);
  const actionButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!upgradeRequested) return;
    setUpgradePrompted(true);
    const next = new URLSearchParams(searchParams.toString());
    next.delete('upgrade');
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [upgradeRequested, searchParams, pathname, router]);

  useEffect(() => {
    if (upgradePrompted && actionButtonRef.current) {
      actionButtonRef.current.focus();
    }
  }, [upgradePrompted, billingLoaded]);

  return { upgradePrompted, actionButtonRef };
}

function useBillingPortalMutations(orgId: string) {
  const checkout = useApiMutation<{ url: string }, undefined>({
    mutationFn: () =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].billing.checkout.$post({
            param: { orgId },
            json: { returnTo: checkoutReturnPath() },
          }),
        'Could not open Docket Pro checkout.',
      ),
    failureTitle: 'Could not open Docket Pro checkout.',
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
  const portal = useApiMutation<{ url: string }, undefined>({
    mutationFn: () =>
      unwrap(
        () => api.v1.orgs[':orgId'].billing.portal.$post({ param: { orgId } }),
        'Could not open billing management.',
      ),
    failureTitle: 'Could not open billing management.',
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
  return { checkout, portal };
}

function BillingUpgradeBanner({
  upgradePrompted,
  canManageBilling,
  complimentary,
  planName,
}: BillingUpgradeBannerProps): JSX.Element | null {
  if (!upgradePrompted || !canManageBilling || complimentary) return null;
  return (
    <InlineBanner tone="info" title={`Upgrade this workspace to ${planName}`}>
      Review the plan details below and continue to checkout when you are ready.
    </InlineBanner>
  );
}

function billingStatusLead(
  product: BillingProduct | undefined,
  isPersonal: boolean,
  targetPlanName: string,
): string {
  if (product) {
    const activePlan = getPaidPlan(product.productKey);
    return `${activePlan.name} includes shared work, integrations, and MCP. ${activePlan.athena.summary}`;
  }
  return isPersonal
    ? 'Personal planning, scheduling, and time tracking remain writable on free Docket.'
    : `Shared work is read-only until an administrator adds ${targetPlanName}.`;
}

function BillingStatusDetails({
  product,
  targetPlanName,
  complimentary,
  isPersonal,
  effectiveDiscount,
}: BillingStatusDetailsProps): JSX.Element {
  const activePlanName = product ? getPaidPlan(product.productKey).name : targetPlanName;
  return (
    <>
      <p className="text-on-surface-variant text-body-medium">
        {billingStatusLead(product, isPersonal, targetPlanName)}
      </p>
      {complimentary ? (
        <p className="text-on-surface-variant text-body-medium">
          All current and future {activePlanName} features are included. No payment method or
          renewal is required.
        </p>
      ) : null}
      {product?.status === 'trialing' && product.trialEndsAt ? (
        <p className="text-on-surface-variant text-body-medium">
          Your trial ends {formatDate(product.trialEndsAt)}.
          {!product.cancelAtPeriodEnd ? ' Your first monthly charge follows on that date.' : null}
        </p>
      ) : null}
      {product?.status === 'active' && !product.cancelAtPeriodEnd && product.renewalDate ? (
        <p className="text-on-surface-variant text-body-medium">
          Your next renewal is {formatDate(product.renewalDate)}.
        </p>
      ) : null}
      {product?.cancelAtPeriodEnd && product.cancellationDate ? (
        <p className="text-on-surface-variant text-body-medium">
          Your Pro features remain available through {formatDate(product.cancellationDate)}. After
          that, shared work becomes read-only. You can export or reactivate at any time. Docket does
          not delete workspace data when Pro ends.
        </p>
      ) : null}
      {product?.status === 'past_due' ? (
        <InlineBanner tone="critical" title="We could not collect this payment.">
          Update the payment method
          {product.graceEndsAt ? ` by ${formatDate(product.graceEndsAt)}` : ''} to keep editing
          shared work.
        </InlineBanner>
      ) : null}
      {product?.status === 'canceled' ? (
        <p className="text-on-surface-variant text-body-medium">
          Shared work is read-only. Docket keeps it available for viewing and export, and an
          administrator can reactivate Pro at any time.
        </p>
      ) : null}
      {effectiveDiscount ? (
        <p className="text-on-surface-variant text-body-medium">
          Your {effectiveDiscount.percentOff}% discount is active through{' '}
          {formatDate(effectiveDiscount.endsAt)}. Docket will review eligibility on{' '}
          {formatDate(effectiveDiscount.reviewAt)}.
        </p>
      ) : null}
    </>
  );
}

function actionLabelForProduct(
  product: BillingProduct | undefined,
  targetPlanName: string,
  canOpenPortal: boolean,
): string {
  if (!canOpenPortal) {
    return product ? `Reactivate ${product.name}` : `Start ${targetPlanName} trial`;
  }
  return product?.status === 'past_due' ? 'Update payment method' : 'Manage billing';
}

function BillingPlanAction({
  summary,
  product,
  targetPlanName,
  complimentary,
  canOpenPortal,
  pending,
  actionButtonRef,
  onTrigger,
}: BillingPlanActionProps): JSX.Element | null {
  if (!summary.canManageBilling) {
    return (
      <p className="text-on-surface-variant text-body-medium">
        A workspace administrator can change billing. You can still see the plan and dates.
      </p>
    );
  }
  if (complimentary) return null;
  if (!canOpenPortal && !summary.checkoutEnabled) {
    return (
      <p className="text-on-surface-variant text-body-medium">
        {targetPlanName} checkout is not open yet. Existing subscriptions and billing management
        stay available.
      </p>
    );
  }
  return (
    <div className="flex flex-nowrap items-center gap-2 overflow-hidden">
      <Button ref={actionButtonRef} type="button" onClick={onTrigger} disabled={pending}>
        {actionLabelForProduct(product, targetPlanName, canOpenPortal)}
      </Button>
    </div>
  );
}

function BillingPlanCard({
  summary,
  isPersonal,
  pending,
  actionButtonRef,
  onTrigger,
}: BillingPlanCardProps): JSX.Element {
  const [product] = summary.products;
  const targetPlan = getPlanForWorkspace(isPersonal);
  const activePlan = product ? getPaidPlan(product.productKey) : targetPlan;
  const complimentary = product?.source === 'complimentary' && product.status === 'active';
  const canOpenPortal = product?.source === 'stripe' && product.status !== 'canceled';
  const displayedPrice = formatPlanPriceLine(activePlan.key, summary.listPrice);

  return (
    <section className="border-outline-variant flex max-w-2xl flex-col gap-5 rounded-lg border p-5">
      <div className="flex flex-nowrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-on-surface text-title-medium">
            {complimentary ? `Complimentary ${activePlan.name}` : product ? product.name : 'Docket'}
          </h3>
          {!complimentary ? (
            <p className="text-on-surface-variant text-body-medium mt-1">
              {product ? displayedPrice : 'Free'}
            </p>
          ) : null}
        </div>
        <span className="text-on-surface text-label-large shrink-0">
          {statusLabel(product, summary.accessMode)}
        </span>
      </div>

      <BillingStatusDetails
        product={product}
        targetPlanName={targetPlan.name}
        complimentary={complimentary}
        isPersonal={isPersonal}
        effectiveDiscount={summary.effectiveDiscount}
      />

      <BillingPlanAction
        summary={summary}
        product={product}
        targetPlanName={targetPlan.name}
        complimentary={complimentary}
        canOpenPortal={canOpenPortal}
        pending={pending}
        actionButtonRef={actionButtonRef}
        onTrigger={onTrigger}
      />
    </section>
  );
}

function SubmittedTimeReportsCard({
  orgId,
  isPersonal,
}: SubmittedTimeReportsCardProps): JSX.Element | null {
  if (isPersonal) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-title-medium text-on-surface">Submitted time reports</h2>
      <p className="text-on-surface-variant text-body-medium">
        Review immutable time allocation snapshots submitted by workspace contributors.
      </p>
      <div>
        <Button variant="secondary" asChild>
          <Link href={`/orgs/${orgId}/time-reports`}>View submitted time reports</Link>
        </Button>
      </div>
    </section>
  );
}

/** Organization-product billing settings. */
export function BillingSettings({ orgId, isPersonal }: BillingSettingsProps): JSX.Element {
  const billingQ = useApiQuery(
    apiQueryOptions(
      queryKeys.billing(orgId),
      () => api.v1.orgs[':orgId'].billing.$get({ param: { orgId } }),
      'Could not load billing information.',
    ),
  );
  const { upgradePrompted, actionButtonRef } = useUpgradePromptFocus(billingQ.data);
  const { checkout, portal } = useBillingPortalMutations(orgId);

  // placeholder: this workspace's plan, seat count and renewal, all read from the provider.
  if (billingQ.isPending) return <Skeleton className="h-72 max-w-2xl rounded-lg" />;
  if (billingQ.isError) return <QueryLoadFailure title="Billing" query={billingQ} />;

  const summary = billingQ.data;
  const [product] = summary.products;
  const targetPlan = getPlanForWorkspace(isPersonal);
  const complimentary = product?.source === 'complimentary' && product.status === 'active';
  const canOpenPortal = product?.source === 'stripe' && product.status !== 'canceled';
  const mutation = canOpenPortal ? portal : checkout;

  return (
    <div className="flex flex-col gap-8">
      <SectionHeader
        title="Billing"
        description="See your current access, upcoming billing dates, and the action that Docket needs next."
      />
      <BillingUpgradeBanner
        upgradePrompted={upgradePrompted}
        canManageBilling={summary.canManageBilling}
        complimentary={complimentary}
        planName={targetPlan.name}
      />
      <BillingPlanCard
        summary={summary}
        isPersonal={isPersonal}
        pending={mutation.isPending}
        actionButtonRef={actionButtonRef}
        onTrigger={() => {
          mutation.mutate(undefined);
        }}
      />
      {!complimentary ? (
        <BillingDiscountsSection
          orgId={orgId}
          isPersonal={isPersonal}
          canManageBilling={summary.canManageBilling}
        />
      ) : null}
      <SubmittedTimeReportsCard orgId={orgId} isPersonal={isPersonal} />
      <WorkspaceDataExportCard
        orgId={orgId}
        isPersonal={isPersonal}
        canManageBilling={summary.canManageBilling}
      />
    </div>
  );
}
