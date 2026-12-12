'use client';

/**
 * `settings` — the Connected accounts tab: a discover-and-manage provider directory.
 *
 * @remarks
 * This is the place to **discover** which external accounts can be linked AND **manage** the ones
 * you have. Every currently usable provider is shown as a {@link ProviderGroup} (driven by
 * {@link IDENTITY_PROVIDER_CATALOG}), with its linked accounts grouped beneath it — so the page
 * scales to many accounts across providers instead of being a one-button display. It is the *only*
 * place linking/unlinking happens; org **Connections** then pick one of these accounts to sync
 * resources from. User-scoped: the same directory shows regardless of which org's settings are open.
 *
 * A provider appears when it can be linked now or when the user already has a linked account.
 * Runtime/deployment status is never exposed as roadmap copy in production UI.
 */
import type { IdentityOut, IdentityProvider } from '@docket/identity-access/identity-contract';
import { Skeleton } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import NextLink from '@/components/docket-link';
import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';

import { presentFailure, QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { atprotoReturnError } from '@/lib/atproto-sign-in';
import { authClient } from '@/lib/auth-client';
import { usePublicConfig } from '@/lib/public-config';
import { STALE, apiQueryOptions, queryKeys, unwrap, useApiQuery } from '@/lib/query';

import { AtprotoLinkForm } from './atproto-link-form';
import { IDENTITY_PROVIDER_CATALOG } from './identity-providers';
import { ProviderGroup } from './provider-group';
import { useReauth } from './use-reauth';

/** Props for {@link ConnectedAccountsTab}. */
export interface ConnectedAccountsTabProps {
  /** The active organization id (route context; identities are user-scoped, not org-scoped). */
  orgId: string;
}

/** The Connected accounts settings tab — a provider directory to discover and manage linked accounts. */
export function ConnectedAccountsTab({ orgId }: ConnectedAccountsTabProps): JSX.Element {
  const qc = useQueryClient();
  const reauth = useReauth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addingProvider, setAddingProvider] = useState<IdentityProvider | null>(null);
  const atprotoLink = useAtprotoLinkState();

  const { data: config } = usePublicConfig();
  const identitiesQ = useApiQuery(
    apiQueryOptions(
      queryKeys.identities(),
      () => api.v1.me.identities.$get(),
      'Could not load connected accounts.',
      { staleTime: STALE.static },
    ),
  );
  const identities: readonly IdentityOut[] = identitiesQ.data?.items ?? [];
  const loading = identitiesQ.isPending;
  const configured = useMemo(() => {
    const providers = new Set<string>(config?.oauthProviders ?? []);
    if (identitiesQ.data?.googleOAuth?.available !== true) providers.delete('google');
    return providers;
  }, [config?.oauthProviders, identitiesQ.data?.googleOAuth?.available]);

  /** The linked accounts grouped by provider, so each provider lists its own. */
  const byProvider = useMemo(() => {
    const map = new Map<IdentityProvider, IdentityOut[]>();
    for (const identity of identities) {
      const list = map.get(identity.provider) ?? [];
      list.push(identity);
      map.set(identity.provider, list);
    }
    return map;
  }, [identities]);
  const visibleProviders = useMemo(
    () =>
      IDENTITY_PROVIDER_CATALOG.filter(
        (entry) => configured.has(entry.id) || (byProvider.get(entry.id)?.length ?? 0) > 0,
      ),
    [byProvider, configured],
  );

  const openAtprotoLink = atprotoLink.open;
  const onAdd = useCallback(
    (provider: IdentityProvider): void => {
      if (provider === 'atproto') {
        openAtprotoLink();
        return;
      }
      setAddingProvider(provider);
      // Redirects to the provider's account chooser; on return this page remounts and refetches.
      authClient
        .linkSocial({ provider, callbackURL: window.location.pathname })
        .catch((err: unknown) => {
          presentFailure(err, 'Could not start linking that account.');
          setAddingProvider(null);
        });
    },
    [openAtprotoLink],
  );

  const onRemove = useCallback(
    (provider: IdentityProvider, accountId: string): void => {
      setBusyId(accountId);
      reauth()
        .then(() =>
          unwrap(
            () =>
              api.v1.me.identities[':provider'][':accountId'].$delete({
                param: { provider, accountId },
              }),
            'Could not remove this account.',
          ),
        )
        .then(() => qc.invalidateQueries({ queryKey: queryKeys.identities() }))
        .catch((err: unknown) => {
          presentFailure(err, 'Could not remove this account.');
        })
        .finally(() => {
          setBusyId(null);
        });
    },
    [qc, reauth],
  );

  return (
    <section className="flex flex-col gap-4" aria-label="Connected accounts">
      <p className="text-on-surface-variant text-body-medium max-w-prose">
        Link the external accounts you work in — Docket can then sync their work. Choose what
        actually syncs, and into which workspace, in{' '}
        <NextLink
          href={`/orgs/${orgId}/settings/connections`}
          className="text-on-surface text-label-large underline-offset-2 hover:underline"
        >
          Connections
        </NextLink>
        .
      </p>

      {/* placeholder: which identity providers the caller has actually linked, and under which
          account. The "Linked accounts" heading and the provider catalog's own names are static. */}
      {loading ? (
        <ConnectedAccountsSkeleton />
      ) : identitiesQ.isError ? (
        <QueryLoadFailure size="panel" title="Connected accounts" query={identitiesQ} />
      ) : (
        <ul className="flex flex-col gap-2">
          {visibleProviders.map((entry) => (
            <ProviderGroup
              key={entry.id}
              entry={entry}
              accounts={byProvider.get(entry.id) ?? []}
              configured={configured.has(entry.id)}
              adding={addingProvider === entry.id}
              busyId={busyId}
              onAdd={onAdd}
              onRemove={onRemove}
              addForm={
                entry.id === 'atproto' && atprotoLink.showing ? (
                  <AtprotoLinkForm initialError={atprotoLink.error} onCancel={atprotoLink.close} />
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Whether the Bluesky handle form is showing, and the error a returned link attempt carried. */
interface AtprotoLinkState {
  readonly showing: boolean;
  readonly error: string | null;
  readonly open: () => void;
  readonly close: () => void;
}

/**
 * The Bluesky link form's state. A failed link returns here with `?error=atproto_*`; the form opens
 * with that message, and the parameter is removed so a reload does not show it again.
 */
function useAtprotoLinkState(): AtprotoLinkState {
  const [showing, setShowing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const message = atprotoReturnError(url.searchParams.get('error'));
    if (!message) return;
    setError(message);
    setShowing(true);
    url.searchParams.delete('error');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const open = useCallback((): void => {
    setError(null);
    setShowing(true);
  }, []);
  const close = useCallback((): void => {
    setError(null);
    setShowing(false);
  }, []);

  return { showing, error, open, close };
}

/** Placeholder rows while the linked accounts load. */
function ConnectedAccountsSkeleton(): JSX.Element {
  return (
    <ul className="flex flex-col gap-2">
      {[0, 1, 2].map((i) => (
        <li key={i} className="px-4 py-3">
          <div className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-xl" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-28" />
            </div>
            <Skeleton className="h-7 w-24 rounded-md" />
          </div>
        </li>
      ))}
    </ul>
  );
}
