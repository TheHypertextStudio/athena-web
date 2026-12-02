'use client';

/**
 * `today` — explicit directive acknowledgment control for the current day's posture snapshot.
 */
import type { DirectiveOut } from '@docket/planning/scheduling-directive-contract';
import { CheckCircle2 } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { api } from '@/lib/api';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

/** Props for {@link DirectiveAcknowledgeButton}. */
export interface DirectiveAcknowledgeButtonProps {
  /** Current day directive snapshot to acknowledge. */
  readonly directive: DirectiveOut | undefined;
  /** Optional callback after the acknowledgment persists. */
  readonly onAcknowledged?: () => void;
}

/** Acknowledge the active directive snapshot and show whether this posture is already recorded. */
export function DirectiveAcknowledgeButton({
  directive,
  onAcknowledged,
}: DirectiveAcknowledgeButtonProps): JSX.Element | null {
  const acknowledgmentsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.directiveAcknowledgments(),
      () => api.v1.directive.acknowledgments.$get(),
      'Could not load directive acknowledgments.',
      { staleTime: STALE.volatile, enabled: directive !== undefined },
    ),
  );

  const acknowledgeMutation = useApiMutation({
    mutationFn: () => {
      if (directive === undefined) {
        return Promise.reject(new Error('No directive snapshot to acknowledge'));
      }
      return unwrap(
        () =>
          api.v1.directive.acknowledge.$post({
            json: {
              directiveId: directive.directiveId,
              appliedPosture: directive.posture,
              enforced: true,
              note: null,
            },
          }),
        'Could not acknowledge directive.',
      );
    },
    invalidateKeys: [['me', 'plan']],
    failureTitle: 'Could not acknowledge directive.',
    onSuccess: () => {
      onAcknowledged?.();
    },
  });

  if (directive === undefined) return null;

  const acknowledged =
    acknowledgmentsQ.data?.items.some((item) => item.directiveId === directive.directiveId) ??
    false;

  return (
    <Button
      type="button"
      size="sm"
      variant={acknowledged ? 'ghost' : 'secondary'}
      disabled={acknowledged || acknowledgeMutation.isPending}
      onClick={() => {
        acknowledgeMutation.mutate(undefined);
      }}
    >
      <CheckCircle2 className="size-3.5" aria-hidden="true" />
      {acknowledged
        ? 'Directive acknowledged'
        : acknowledgeMutation.isPending
          ? 'Acknowledging…'
          : 'Acknowledge directive'}
    </Button>
  );
}
