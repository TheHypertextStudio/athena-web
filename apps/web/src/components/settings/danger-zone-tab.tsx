'use client';

/**
 * `settings` — the Danger zone tab (account deletion).
 *
 * @remarks
 * Reads the account end-of-life status (`GET /v1/me/account`) and renders, in order of urgency:
 * (1) a **pending-deletion banner** with a live countdown + one-click cancel when deletion is
 * scheduled; (2) the **ownership-blocker guide** listing shared workspaces the user solely owns,
 * each linking to that workspace's Members settings to transfer or remove ownership; and (3) the
 * **delete-account card**, whose action is disabled while any blocker remains. The destructive
 * confirmation (email gate + passkey step-up) lives in {@link DeleteAccountDialog}. A failed write
 * is presented as a notice by the mutation that made it.
 */
import { ownUsername, useOwnProfile } from '@/lib/own-profile';
import { type AccountStatusOut, realEmail } from '@docket/identity-access/account-contract';
import { InlineBanner } from '@docket/ui/components';
import { QueryLoadFailure } from '@/components/feedback';
import { Button, Skeleton, Surface } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import { type JSX, useState } from 'react';

import { api } from '@/lib/api';
import { useSession } from '@/lib/auth-client';
import { formatCalendarDate } from '@/lib/format-date';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

import { DeleteAccountDialog } from './delete-account-dialog';
import { SettingsGroup } from './settings-group';
import { SETTINGS_NODES } from './settings-capabilities';
import { sectionHref } from './settings-registry';

/** Whole days from now until an ISO instant (floored at 0). */
function daysUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

/**
 * What the person types to confirm deletion: their email, or for an account without one, their
 * `@username`, else their name.
 */
function useDeleteConfirmText(): string {
  const session = useSession();
  const username = ownUsername(useOwnProfile().profile);
  const email = realEmail(session.data?.user.email);
  if (email) return email;
  if (username) return `@${username}`;
  return session.data?.user.name ?? '';
}

/** The Danger zone settings tab — schedule / cancel account deletion. */
export function DangerZoneTab(): JSX.Element {
  const email = useDeleteConfirmText();
  const [dialogOpen, setDialogOpen] = useState(false);

  const statusQ = useApiQuery(
    apiQueryOptions(
      queryKeys.account(),
      () => api.v1.me.account.$get(),
      'Could not load your account status.',
      { staleTime: STALE.volatile },
    ),
  );

  const cancelDeletion = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.account.reactivation.$post(),
        'Could not cancel your scheduled deletion.',
      ),
    invalidateKeys: [queryKeys.account()],
    failureTitle: 'Could not cancel your scheduled deletion.',
  });

  if (statusQ.isPending) {
    // placeholder: the account's lifecycle state — whether a deletion is already scheduled and
    // for when. The whole panel depends on it: the same region is either "schedule deletion" or
    // "cancel the deletion you scheduled", so there is no correct static copy to show meanwhile.
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }
  if (statusQ.isError) {
    return <QueryLoadFailure size="panel" title="Account settings" query={statusQ} />;
  }

  const status: AccountStatusOut = statusQ.data;
  const pending = status.deletionState === 'pending_deletion';
  const blockers = status.blockers;

  return (
    <section className="flex flex-col gap-6" aria-label="Danger zone">
      {/* Pending-deletion banner */}
      {pending && status.deleteAfterAt ? (
        <InlineBanner
          tone="critical"
          title="Your account is scheduled for deletion"
          action={{
            label: cancelDeletion.isPending ? 'Cancelling…' : 'Cancel deletion',
            onSelect: () => {
              if (!cancelDeletion.isPending) cancelDeletion.mutate(undefined);
            },
          }}
        >
          Docket will permanently delete the account on{' '}
          <span className="text-label-large">{formatCalendarDate(status.deleteAfterAt)}</span> (
          {daysUntil(status.deleteAfterAt)} days left). Cancel any time before then to restore
          everything.
        </InlineBanner>
      ) : null}

      {/* Ownership-blocker guide */}
      {!pending && blockers.length > 0 ? (
        <SettingsGroup
          capability={SETTINGS_NODES.dataDeleteBlockers}
          description={
            <>
              You&apos;re the only owner of{' '}
              {blockers.length === 1 ? 'a shared workspace' : 'some shared workspaces'} with other
              members. Transfer ownership (or delete the workspace) so every workspace keeps an
              owner. Then you can delete your account.
            </>
          }
          body="rows"
        >
          <ul>
            {blockers.map((b) => (
              <li
                key={b.organizationId}
                className="hover:bg-surface-container-high flex items-center justify-between gap-3 px-4 py-3 transition-colors"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="text-on-surface text-title-medium truncate">{b.name}</span>
                  <span className="text-on-surface-variant text-body-medium">
                    {b.memberCount} members · you&apos;re the only owner
                  </span>
                </div>
                <Button asChild variant="secondary" size="sm">
                  <Link href={sectionHref(b.organizationId, 'members')}>Manage members</Link>
                </Button>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ) : null}

      {/* Delete account card */}
      {!pending ? (
        <Surface tone="card" pad="roomy" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-title-small">Delete account</h3>
            <p className="text-body-medium text-on-surface-variant max-w-prose">
              Permanently delete your Docket account, your personal workspace, and any workspace
              only you belong to. You&apos;ll have 14 days to change your mind. Want a copy first?
              Use <span className="text-label-large">Export data</span> before you delete.
            </p>
          </div>
          <div>
            <Button
              type="button"
              variant="destructive"
              disabled={blockers.length > 0 || !email}
              onClick={() => {
                setDialogOpen(true);
              }}
            >
              Delete account…
            </Button>
          </div>
        </Surface>
      ) : null}

      <DeleteAccountDialog open={dialogOpen} onOpenChange={setDialogOpen} email={email} />
    </section>
  );
}
