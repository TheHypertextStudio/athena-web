/** The Lovelace authorization ceremony behind the Lattice section's Connect and Reconnect actions. */
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

import { type LatticeAuthorizationOutcome } from './lattice-copy';
import {
  requestLatticeFedCM,
  type LatticeAuthorizationStart,
  type LatticeFedCMResult,
} from './lattice-fedcm';

/** Renew an attempt this long before it expires, leaving time to sign in on Lovelace. */
const RENEWAL_LEAD_MS = 5 * 60 * 1000;

/** The least time between renewals, so a fast browser clock or a failing request cannot loop. */
const MINIMUM_RENEWAL_INTERVAL_MS = 60 * 1000;

/** How often a visible page compares the clock with the renewal time. */
const RENEWAL_CHECK_INTERVAL_MS = 15 * 1000;

/**
 * Replace a prepared attempt before the server stops accepting it.
 *
 * @remarks
 * The attempt is created when the section loads, because the native dialog has to open on the click
 * itself. A page left open would otherwise send the person through Lovelace with an expired one.
 * Hidden pages wait until they are looked at again, so a forgotten tab creates no attempts.
 *
 * @param started - The prepared attempt, or null before one exists.
 * @param renew - Requests the replacement attempt.
 */
function useAttemptRenewal(started: LatticeAuthorizationStart | null, renew: () => void): void {
  const onDue = useEffectEvent(renew);

  useEffect(() => {
    if (!started) return;
    const preparedAt = Date.now();
    let dueAt = Math.max(
      Date.parse(started.expiresAt) - RENEWAL_LEAD_MS,
      preparedAt + MINIMUM_RENEWAL_INTERVAL_MS,
    );
    const renewWhenDue = (): void => {
      if (document.visibilityState === 'hidden' || Date.now() < dueAt) return;
      dueAt = Date.now() + MINIMUM_RENEWAL_INTERVAL_MS;
      onDue();
    };
    const interval = setInterval(renewWhenDue, RENEWAL_CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', renewWhenDue);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', renewWhenDue);
    };
  }, [started]);
}

/** A native-code completion result in addition to the transport helper's three outcomes. */
type AuthorizationAction =
  | Exclude<LatticeFedCMResult, { readonly kind: 'code' }>
  | { readonly kind: 'completed'; readonly status: LatticeAuthorizationOutcome };

/** A browser ceremony started directly by the click, paired with its pre-created server attempt. */
interface PendingAuthorizationCeremony {
  readonly started: LatticeAuthorizationStart;
  readonly result: Promise<LatticeFedCMResult>;
  /** `prepareGeneration` at the moment this ceremony started, so a stale resolution is ignored. */
  readonly generation: number;
}

/** Wait for the browser ceremony and, when it yields a code, hand that code to the API. */
async function finishCeremony({
  started,
  result,
}: PendingAuthorizationCeremony): Promise<AuthorizationAction> {
  const fedcm = await result;
  if (fedcm.kind !== 'code') return fedcm;
  const completed = await unwrap(
    () =>
      api.v1.me.athena.lattice.authorize.code.$post({
        json: { attemptId: started.attemptId, authorizationCode: fedcm.authorizationCode },
      }),
    'Could not finish the Lovelace connection.',
  );
  return { kind: 'completed', status: completed.status };
}

/**
 * Own the native-first ceremony and its explicit redirect-fallback state.
 *
 * @param enabled - Whether a server attempt should be prepared eagerly.
 * @param onCompleted - Called synchronously inside the completion mutation's `onSuccess`, before
 * this hook's own state commits, so a caller patching other state (e.g. the connection query's
 * cache) does it in the same render as the outcome rather than a `useEffect` later.
 */
export function useLatticeAuthorization(
  enabled: boolean,
  onCompleted?: (outcome: LatticeAuthorizationOutcome) => void,
): {
  readonly authorize: ReturnType<
    typeof useApiMutation<AuthorizationAction, PendingAuthorizationCeremony>
  >;
  readonly prepare: ReturnType<typeof useApiMutation<LatticeAuthorizationStart, number>>;
  readonly authorizationReady: boolean;
  readonly fallbackUrl: string | null;
  readonly resetAuthorization: () => void;
  readonly startAuthorization: () => void;
} {
  const [started, setStarted] = useState<LatticeAuthorizationStart | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const prepareGeneration = useRef(0);

  const prepare = useApiMutation<LatticeAuthorizationStart, number>({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.lattice.authorize.$post(),
        'Could not start the Lovelace connection.',
      ),
    onSuccess: (authorization, generation) => {
      if (generation !== prepareGeneration.current) return;
      setStarted(authorization);
      // An offered redirect belongs to the attempt it was built from, so it is replaced with it.
      setFallbackUrl((offered) => (offered === null ? null : authorization.authorizationUrl));
    },
  });

  useEffect(() => {
    if (!enabled || started || prepare.isPending || prepare.isError) return;
    prepare.mutate(prepareGeneration.current);
  }, [enabled, prepare.isError, prepare.isPending, prepare.mutate, started]);

  useAttemptRenewal(started, () => {
    prepare.mutate(prepareGeneration.current);
  });

  const authorize = useApiMutation<AuthorizationAction, PendingAuthorizationCeremony>({
    mutationFn: finishCeremony,
    onSuccess: (data, { generation }) => {
      // A disconnect that landed while this ceremony was in flight already reset the hook for a
      // fresh attempt; applying a stale ceremony's outcome now would resurrect state (including a
      // `connected: true` cache write) the person has since explicitly undone.
      if (generation !== prepareGeneration.current) return;
      setFallbackUrl(null);
      if (data.kind === 'redirect') {
        window.location.assign(data.authorizationUrl);
        return;
      }
      if (data.kind === 'fallback') {
        setFallbackUrl(data.authorizationUrl);
        return;
      }
      // Authorization attempts are single-use. Prepare a fresh one for a later reconnect instead
      // of retaining the completed PKCE state in this mounted settings section.
      setStarted(null);
      onCompleted?.(data.status);
    },
    invalidateKeys: [queryKeys.latticeConnection(), queryKeys.latticeDevices()],
  });

  return {
    authorize,
    prepare,
    authorizationReady: started !== null,
    fallbackUrl,
    resetAuthorization: () => {
      prepareGeneration.current += 1;
      prepare.reset();
      authorize.reset();
      setStarted(null);
      setFallbackUrl(null);
    },
    startAuthorization: () => {
      if (!started) return;
      // Keep a usable redirect visible while the browser owns a FedCM dialog. Some browsers leave
      // that promise pending without showing a prompt, so waiting for rejection would strand the
      // person on "Connecting…" with no way forward.
      setFallbackUrl(started.authorizationUrl);
      // Active-mode FedCM requires transient user activation. Calling the browser boundary here,
      // before React Query or another network round trip, keeps it on the original click stack.
      const result = requestLatticeFedCM(started);
      authorize.mutate({ started, result, generation: prepareGeneration.current });
    },
  };
}
