'use client';

import { formatUsdCents, PLAN_CATALOG } from '@docket/billing/catalog';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { useActiveOrg } from '@/components/active-org';
import Link from '@/components/docket-link';
import { LoadFailure } from '@/components/feedback';

/** Let an authenticated customer choose which organization should receive Docket Pro. */
export default function StartBillingPage(): JSX.Element {
  const { orgs, orgsLoading, orgsError } = useActiveOrg();

  const proPlan = PLAN_CATALOG.docket_pro;
  const teamsPlan = PLAN_CATALOG.docket_teams;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-on-surface text-headline-small">Choose a workspace</h1>
        <p className="text-on-surface-variant text-body-large">
          {proPlan.name} costs {formatUsdCents(proPlan.monthlyPriceCents)} USD per month for a
          personal workspace with a {String(proPlan.trialDays)}-day free trial. {teamsPlan.name}{' '}
          starts at {formatUsdCents(teamsPlan.monthlyPriceCents)} USD per month for up to{' '}
          {String(teamsPlan.includedMembers)} people on a shared organization, plus tax where
          required. Billing settings will identify the role that can approve the purchase.
        </p>
      </div>

      {/* placeholder: which of the reader's workspaces are eligible to start a trial. */}
      {orgsLoading ? (
        <p className="text-on-surface-variant text-body-medium" role="status">
          Loading your workspaces…
        </p>
      ) : orgsError ? (
        <LoadFailure title="Your workspaces" error={orgsError} size="panel" />
      ) : orgs.length === 0 ? (
        <div className="flex flex-col items-start gap-4">
          <p className="text-on-surface-variant text-body-medium">
            Create a workspace before you add Docket Pro.
          </p>
          <Button asChild>
            <Link href="/onboarding">Create a workspace</Link>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {orgs.map((org) => (
            <li
              key={org.id}
              className="border-outline-variant flex flex-nowrap items-center justify-between gap-4 rounded-lg border p-4"
            >
              <div className="min-w-0">
                <p className="text-on-surface text-title-medium truncate">{org.name}</p>
                <p className="text-on-surface-variant text-body-medium">
                  {org.isPersonal ? 'Personal workspace' : 'Shared organization'}
                </p>
              </div>
              <Button asChild className="shrink-0">
                <Link href={`/orgs/${encodeURIComponent(org.id)}/settings/billing?upgrade=1`}>
                  Choose
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
