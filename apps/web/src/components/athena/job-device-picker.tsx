'use client';

/**
 * The computers that can take held-up work now, one button each.
 *
 * @remarks
 * Shown on work that is waiting for its computer, or was stopped by it. Docket never moves work to
 * another computer by itself, so the person's press is what chooses it. The saved computer is
 * listed too once it is back.
 */
import { notifyFailure } from '@docket/ui/components';
import { Button, Skeleton } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import type { JSX, ReactNode } from 'react';

import {
  LATTICE_UNAVAILABLE_REASON_MESSAGE,
  type LatticeUnavailableReason,
} from '@/app/(app)/settings/athena/lattice-copy';
import DocketLink from '@/components/docket-link';
import { presentFailure } from '@/components/feedback';
import { latticeDevicesDef, sendStoppedWork } from '@/lib/athena/lattice-defs';
import type { PersonalAthenaSessionDetail } from '@/lib/athena/presentation';
import { ApiRequestError, queryKeys, useApiMutation, useApiQuery } from '@/lib/query';

import { useFollowWork } from './follow-work';

/** What the notice says when the work could not be sent. */
const SEND_FAILURE = 'Could not send this work.';

/** Reasons that asking again can clear; every other one is settled in Settings. */
const RETRYABLE_REASONS: ReadonlySet<LatticeUnavailableReason> = new Set([
  'gateway_unreachable',
  'gateway_error',
]);

/** The notice for a refusal the person can act on, or `null` for the ordinary failure notice. */
function refusalTitle(error: unknown): string | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.code === 'lattice_unavailable') return 'That computer is no longer ready.';
  if (error.code === 'conflict') return 'This work was already sent again.';
  return null;
}

/** Report a send that did not go through. */
function reportSendFailure(error: unknown): void {
  const title = refusalTitle(error);
  if (title === null) {
    presentFailure(error, SEND_FAILURE);
    return;
  }
  notifyFailure({ title, dedupeKey: `failure:${title}` });
}

/** Props for {@link NoReadyComputer}. */
interface NoReadyComputerProps {
  readonly message: string;
  readonly action: ReactNode;
}

/** Why no computer can be offered, beside the one thing that can change it. */
function NoReadyComputer({ message, action }: NoReadyComputerProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2" role="status">
      <p className="text-on-surface text-body-medium">{message}</p>
      {action}
    </div>
  );
}

/** Props for {@link JobDevicePicker}. */
export interface JobDevicePickerProps {
  /** The held-up work to send again. */
  readonly sessionId: string;
  /** Docket is still waiting for the first computer, so nothing is asked of the person. */
  readonly waiting: boolean;
}

/** Offer every ready computer for one piece of held-up work. */
export function JobDevicePicker({ sessionId, waiting }: JobDevicePickerProps): JSX.Element | null {
  const queryClient = useQueryClient();
  const follow = useFollowWork();
  const devicesQ = useApiQuery(latticeDevicesDef());
  const send = useApiMutation<PersonalAthenaSessionDetail, string>({
    mutationFn: (deviceId) => sendStoppedWork(sessionId, deviceId),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.athenaSession(next.id), next);
      follow?.(next.id);
    },
    onError: reportSendFailure,
    failure: 'silent',
    // Covers the queue, the stopped entry and the computers themselves.
    invalidateKeys: [queryKeys.athena(), queryKeys.hubWorking()],
    // The buttons stay off until this entry knows it was sent, so one press cannot become two.
    awaitInvalidation: true,
  });

  if (devicesQ.isPending) {
    // placeholder: which of the person's computers are awake, which only the gateway knows.
    return <Skeleton className="mb-2 h-8 w-48" />;
  }

  const ready = devicesQ.data?.devices.filter((device) => device.ready) ?? [];
  // The work carries on by itself when its computer comes back, so there is nothing to ask for yet.
  if (waiting && ready.length === 0) return null;

  const checkAgain = (
    <Button
      type="button"
      variant="secondary"
      controlSize="md"
      disabled={devicesQ.isFetching}
      onClick={() => {
        void devicesQ.refetch();
      }}
    >
      Check again
    </Button>
  );
  const reason = devicesQ.data?.unavailableReason ?? null;
  if (reason !== null) {
    return (
      <NoReadyComputer
        message={LATTICE_UNAVAILABLE_REASON_MESSAGE[reason]}
        action={
          RETRYABLE_REASONS.has(reason) ? (
            checkAgain
          ) : (
            <Button asChild variant="secondary" controlSize="md">
              <DocketLink href="/settings/athena">Open Athena settings</DocketLink>
            </Button>
          )
        }
      />
    );
  }
  if (!devicesQ.data) {
    return <NoReadyComputer message="Could not load your computers." action={checkAgain} />;
  }
  if (ready.length === 0) {
    return <NoReadyComputer message="None of your computers is ready." action={checkAgain} />;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 pb-2">
      {ready.map((device, index) => (
        <Button
          key={device.id}
          type="button"
          variant={index === 0 ? 'default' : 'secondary'}
          controlSize="md"
          className="max-w-full"
          disabled={send.isPending}
          onClick={() => {
            send.mutate(device.id);
          }}
        >
          <span className="truncate">Send to {device.name}</span>
        </Button>
      ))}
    </div>
  );
}
