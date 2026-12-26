'use client';

/**
 * Cross-org task pull trigger and dialog for the resting Today screen.
 *
 * Reuses {@link ExistingWorkBrowser} from daily planning so search, workspace filtering,
 * scope filtering, due filtering, and bulk selection share one implementation.
 */
import { Plus } from '@docket/ui/icons';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useMemo, useState } from 'react';

import {
  type DailyWorkBrowserController,
  ExistingWorkBrowser,
} from '@/components/daily-planning/daily-planning-add';
import {
  type DailyWorkScope,
  useAvailableDailyWork,
} from '@/components/daily-planning/daily-planning-queries';
import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** Props for {@link PullFromOrgAction}. */
export interface PullFromOrgActionProps {
  /** Calendar day (`YYYY-MM-DD`) to pull tasks into. */
  readonly date: string;
  /** Timezone used to format due dates inside the picker. */
  readonly displayTimezone: string;
  /** Task ids already present on today's plan (marked `In plan` inside the picker). */
  readonly plannedTaskIds: readonly string[];
  /** Next sort index appended at the end of today's plan. */
  readonly nextSort: number;
  /** Invoked after one or more tasks are added to today's plan. */
  readonly onAdded?: (() => void) | undefined;
}

/** Task selection payload posted onto today's daily plan. */
interface PullTaskItem {
  readonly taskId: string;
  readonly organizationId: string;
  readonly title: string;
  readonly plannedMinutes?: number | undefined;
}

/** Button + dialog letting a user pull existing tasks from any org onto Today. */
export function PullFromOrgAction({
  date,
  displayTimezone,
  plannedTaskIds,
  nextSort,
  onAdded,
}: PullFromOrgActionProps): JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        controlSize="sm"
        className="gap-1.5 self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Plus aria-hidden="true" className="size-4" />
        Pull from any org…
      </Button>
      {open ? (
        <PullFromOrgDialog
          date={date}
          displayTimezone={displayTimezone}
          plannedTaskIds={plannedTaskIds}
          nextSort={nextSort}
          onClose={() => {
            setOpen(false);
          }}
          onAdded={onAdded}
        />
      ) : null}
    </>
  );
}

/** Props for {@link PullFromOrgDialog}. */
interface PullFromOrgDialogProps extends PullFromOrgActionProps {
  readonly onClose: () => void;
}

function usePullFromOrgBrowser({
  date,
  displayTimezone,
  plannedTaskIds,
  nextSort,
  onAdded,
}: PullFromOrgActionProps): DailyWorkBrowserController {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [workScope, setWorkScope] = useState<DailyWorkScope>('all');
  const [workOrganization, setWorkOrganization] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [addedIds, setAddedIds] = useState<readonly string[]>([]);

  const searchQ = useAvailableDailyWork(
    date,
    search,
    { scope: workScope, orgId: workOrganization, dueOnly },
    true,
  );

  const addMutation = useApiMutation({
    mutationFn: async (items: readonly PullTaskItem[]) => {
      for (const [offset, item] of items.entries()) {
        await unwrap(
          () =>
            api.v1['daily-plan'].$post({
              json: {
                refOrganizationId: item.organizationId,
                refTaskId: item.taskId,
                date,
                sort: nextSort + addedIds.length + offset,
              },
            }),
          'Could not add that task to today.',
        );
      }
      return items;
    },
    onSuccess: (items) => {
      setAddedIds((current) => [...current, ...items.map((item) => item.taskId)]);
      for (const item of items) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.task(item.organizationId, item.taskId),
        });
      }
      onAdded?.();
    },
    invalidateKeys: [queryKeys.today(date), queryKeys.dailyPlan(date), queryKeys.agenda(date)],
  });

  const draftTasks = useMemo(
    () => [...new Set([...plannedTaskIds, ...addedIds])].map((taskId) => ({ taskId })),
    [addedIds, plannedTaskIds],
  );

  return {
    search,
    setSearch,
    searchQ,
    workScope,
    setWorkScope,
    workOrganization,
    setWorkOrganization,
    dueOnly,
    setDueOnly,
    timezone: displayTimezone,
    draft: { tasks: draftTasks },
    addTask: (taskId, organizationId, title) => {
      addMutation.mutate([{ taskId, organizationId, title }]);
    },
    addTasks: (items) => {
      addMutation.mutate(items);
    },
  };
}

function PullFromOrgDialog({ onClose, ...props }: PullFromOrgDialogProps): JSX.Element {
  const browserController = usePullFromOrgBrowser(props);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'large' }}>
        <DialogHeader>
          <DialogTitle>Pull from any org</DialogTitle>
          <DialogDescription>
            Choose unfinished tasks from any workspace to add to today’s plan.
          </DialogDescription>
        </DialogHeader>
        <ExistingWorkBrowser plan={browserController} />
      </DialogContent>
    </Dialog>
  );
}
