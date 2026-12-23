'use client';

/** Read and change how one Athena assignment repeats. */
import type { AthenaAssignmentOut } from '@docket/athena/athena-contract';

import { api } from '@/lib/api';
import { athenaRepeatsDef, NO_REPEAT, ON_CHANGE } from '@/lib/athena/repeats';
import { queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

const SAVE_FAILED = 'Could not change how this repeats.';

/** The trigger routes of an assignment. */
function triggerRoutes() {
  return api.v1.me.athena.assignments[':id'].triggers;
}

/** Run the assignment every `minutes`, replacing anything else that starts it. */
async function repeatEvery(
  assignmentId: string,
  current: AthenaAssignmentOut | undefined,
  minutes: number,
): Promise<void> {
  const scheduled = current?.triggers.find((trigger) => trigger.type === 'scheduled');
  await unwrap(
    () =>
      scheduled
        ? triggerRoutes()[':triggerId'].$patch({
            param: { id: assignmentId, triggerId: scheduled.id },
            json: { scheduleMinutes: minutes, enabled: true },
          })
        : triggerRoutes().$post({
            param: { id: assignmentId },
            json: { type: 'scheduled', scheduleMinutes: minutes, cooldownMinutes: 5 },
          }),
    SAVE_FAILED,
  );
  await removeTriggers(assignmentId, current, scheduled?.id);
}

/** Remove what starts the assignment, except the trigger named by `keepId`. */
async function removeTriggers(
  assignmentId: string,
  current: AthenaAssignmentOut | undefined,
  keepId?: string,
): Promise<void> {
  for (const trigger of current?.triggers ?? []) {
    if (trigger.id === keepId) continue;
    await unwrap(
      () =>
        triggerRoutes()[':triggerId'].$delete({
          param: { id: assignmentId, triggerId: trigger.id },
        }),
      SAVE_FAILED,
    );
  }
}

/** One assignment's repeat, and the changes a person can make to it. */
export interface AssignmentRepeat {
  /** The assignment, once loaded and only when it repeats. */
  readonly assignment: AthenaAssignmentOut | undefined;
  readonly pending: boolean;
  /** Choose a Repeat menu value: an interval in minutes, or {@link NO_REPEAT}. */
  readonly choose: (value: string) => void;
  readonly setPaused: (paused: boolean) => void;
}

/**
 * Read and change how one assignment repeats.
 *
 * @param assignmentId - The assignment, or `undefined` for work that did not come from one.
 */
export function useAssignmentRepeat(assignmentId: string | undefined): AssignmentRepeat {
  const repeats = useApiQuery({ ...athenaRepeatsDef, enabled: assignmentId !== undefined });
  const assignment = repeats.data?.items.find((item) => item.id === assignmentId);
  const invalidateKeys = [queryKeys.athenaAssignments()];

  const choose = useApiMutation({
    mutationFn: async (value: string) => {
      if (!assignmentId || value === ON_CHANGE) return;
      if (value === NO_REPEAT) await removeTriggers(assignmentId, assignment);
      else await repeatEvery(assignmentId, assignment, Number(value));
    },
    invalidateKeys,
  });
  const pause = useApiMutation({
    mutationFn: async (paused: boolean) => {
      for (const trigger of assignment?.triggers ?? []) {
        await unwrap(
          () =>
            triggerRoutes()[':triggerId'].$patch({
              param: { id: trigger.assignmentId, triggerId: trigger.id },
              json: { enabled: !paused },
            }),
          SAVE_FAILED,
        );
      }
    },
    invalidateKeys,
  });

  return {
    assignment,
    pending: choose.isPending || pause.isPending,
    choose: (value) => {
      choose.mutate(value);
    },
    setPaused: (paused) => {
      pause.mutate(paused);
    },
  };
}
