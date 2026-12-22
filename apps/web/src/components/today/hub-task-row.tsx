'use client';

/**
 * `today/hub-task-row` — one cross-workspace task as a row, on the shared row primitive.
 *
 * @remarks
 * The Hub's cross-workspace surfaces all render the same item shape and had each hand-rolled it.
 * `day-tasks-panel.tsx` and `all-tasks-client.tsx` grew their own `formatDue` and their own row
 * markup, and Today's own list rendered three of the eight fields `HubTaskItem` carries — dropping
 * `state`, `priority`, and `dueDate`, so the page showed strictly less than the rail beside it while
 * reading the identical payload.
 *
 * This row is now composed from {@link EntityListRow} rather than a bespoke flex container, so the
 * density, hover tone, inset focus ring, and truncation behaviour are the product's one row
 * vocabulary instead of this file's opinion. The `meta` band hides itself below the row's own
 * container breakpoint, which is how a narrow Today column degrades to title-only without a media
 * query.
 *
 * It renders both shapes the day needs: a plain {@link HubTaskItem}, and the {@link HubTodayPlanItem}
 * the accepted plan carries — the plan extras (estimate, timebox, blocked, dependency impact) are
 * read off the item when present, so "Needs you" and "The day" are one component, not two.
 *
 * The title edits in place for contributors. Details open from a separate action, so the editing
 * control never sits inside a row link.
 */
import type { HubTaskItem, HubTodayPlanItem } from '../../lib/contracts/hub';
import { EntityListRow, RowMeta, StatusIcon } from '@docket/ui/components';
import { CircleStop, OpenInNew } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

import { formatDay } from '@/components/date-picker';
import { EditableTitle } from '@/components/editor/editable-title';
import { OrgChip } from '@/components/org-chip';
import { ObjectSurface } from '@/components/objects/object-surface';
import { useRenameDailyTask } from '@/components/daily-planning/daily-planning-queries';
import { fetchAllMembers, fetchAllRoles } from '@/lib/org-collection-pages';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, STALE, useApiListQuery } from '@/lib/query';
import { todayISODate } from '@/lib/today';
import { useOrgCapability } from '@/lib/use-org-capability';

import { planTiming, PlanTimingLabel } from './plan-timing';

/** Props for {@link HubTaskRow}. */
export interface HubTaskRowProps {
  /** The task to render. Accepts the accepted-plan shape so the day's rows carry their extras. */
  readonly task: HubTaskItem | HubTodayPlanItem;
  /** Display name for the task's workspace, for the chip. */
  readonly orgLabel: string;
  /** Optional lead shown before the title — a time, or why the row is here. */
  readonly lead?: string;
  /** The timezone the timebox time should be read in. */
  readonly displayTimezone?: string;
  /**
   * Extra classes for the row element.
   *
   * @remarks
   * Exists so a list can make the row flex beside sibling controls. The title editor and details
   * link sit inside the row. Task actions live beside it in `day-plan.tsx`.
   */
  readonly className?: string;
  /** Extra content under the summary, shown in full. */
  readonly detail?: ReactNode;
  /** Controls placed before the details link. */
  readonly actions?: ReactNode;
}

/** The lines under the title, or nothing when the row has neither a summary nor extra detail. */
function subtitleProps(
  summary: string | null,
  detail: ReactNode,
): { readonly subtitle?: ReactNode; readonly wrap?: 'all' } {
  if (summary === null && !detail) return {};
  return {
    subtitle: (
      <>
        {summary}
        {detail}
      </>
    ),
    wrap: 'all',
  };
}

/** Whether an item carries the accepted-plan enrichment. */
function isPlanItem(task: HubTaskItem | HubTodayPlanItem): task is HubTodayPlanItem {
  return 'planItemId' in task;
}

function useCanRename(organizationId: string): boolean {
  const members = useApiListQuery(
    apiQueryOptions(
      queryKeys.members(organizationId),
      () => fetchAllMembers(api, organizationId),
      'Could not load members.',
      { staleTime: STALE.static },
    ),
  );
  const roles = useApiListQuery(
    apiQueryOptions(
      queryKeys.roles(organizationId),
      () => fetchAllRoles(api, organizationId),
      'Could not load roles.',
      { staleTime: STALE.static },
    ),
  );
  return useOrgCapability(members.data?.items ?? [], roles.data?.items ?? [], 'contribute');
}

function TaskRowMeta({
  task,
  orgLabel,
  displayTimezone,
}: {
  readonly task: HubTaskRowProps['task'];
  readonly orgLabel: string;
  readonly displayTimezone: string | undefined;
}): JSX.Element {
  const plan = isPlanItem(task) ? task : null;
  const time = plan ? planTiming(plan, displayTimezone) : null;
  const overdue = task.dueDate != null && task.dueDate < todayISODate();
  const due =
    task.dueDate == null ? null : formatDay(task.dueDate, { month: 'short', day: 'numeric' });
  return (
    <>
      {plan?.blocked ? (
        <RowMeta tone="error">
          <CircleStop aria-hidden="true" className="size-3.5" /> Blocked
        </RowMeta>
      ) : null}
      {plan && plan.dependencyImpact > 0 ? (
        <RowMeta tabular>Unblocks {String(plan.dependencyImpact)}</RowMeta>
      ) : null}
      {time ? (
        <RowMeta tabular className="min-w-20">
          <PlanTimingLabel timing={time} />
        </RowMeta>
      ) : null}
      {due ? (
        <RowMeta tabular tone={overdue ? 'error' : 'default'} className="min-w-12">
          {due}
        </RowMeta>
      ) : null}
      <RowMeta>
        <OrgChip orgId={task.organizationId} name={orgLabel} />
      </RowMeta>
    </>
  );
}

/** The rename a row performs, with the title that failed to save so the row can offer a retry. */
interface TitleEdit {
  readonly visibleTitle: string;
  readonly failedTitle: string | null;
  readonly saveTitle: (title: string) => void;
}

/** Show a new title at once and keep it on screen while a failed save waits for a retry. */
function useTitleEdit(task: HubTaskRowProps['task']): TitleEdit {
  const rename = useRenameDailyTask(todayISODate());
  const [visibleTitle, setVisibleTitle] = useState(task.title);
  const [failedTitle, setFailedTitle] = useState<string | null>(null);
  useEffect(() => {
    if (!failedTitle) setVisibleTitle(task.title);
  }, [task.title, failedTitle]);
  const save = async (title: string): Promise<void> => {
    setVisibleTitle(title);
    try {
      await rename.mutateAsync({ organizationId: task.organizationId, taskId: task.id, title });
      setFailedTitle(null);
    } catch {
      setFailedTitle(title);
    }
  };
  return {
    visibleTitle,
    failedTitle,
    saveTitle: (title) => {
      void save(title);
    },
  };
}

/**
 * One cross-workspace task row, draggable onto the calendar and linking into the task.
 *
 * @remarks
 * The title carries no `truncate`: it is a textarea, which cannot draw an ellipsis, so on a phone
 * a long title was cut mid-word. It wraps onto a second line instead.
 */
export default function HubTaskRow({
  task,
  orgLabel,
  lead,
  displayTimezone,
  className,
  detail,
  actions,
}: HubTaskRowProps): JSX.Element {
  const href = `/orgs/${task.organizationId}/tasks/${task.id}`;
  const object = {
    kind: 'task' as const,
    id: task.id,
    organizationId: task.organizationId,
    title: task.title,
  };
  const canRename = useCanRename(task.organizationId);
  const { visibleTitle, failedTitle, saveTitle } = useTitleEdit(task);

  return (
    <ObjectSurface object={object} surfaceId="today">
      <EntityListRow
        {...(className === undefined ? {} : { className })}
        interactive={false}
        leading={<StatusIcon type={task.stateType} />}
        {...subtitleProps(task.summary, detail)}
        title={
          <>
            {lead ? (
              <span className="text-on-surface-variant text-label-medium w-14 shrink-0 tabular-nums">
                {lead}
              </span>
            ) : null}
            <EditableTitle
              value={visibleTitle}
              onSave={saveTitle}
              canEdit={canRename}
              ariaLabel={`Task title: ${visibleTitle}`}
              className="text-on-surface text-title-medium min-w-0"
            />
          </>
        }
        trailing={
          <>
            {failedTitle ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  saveTitle(failedTitle);
                }}
              >
                Retry
              </Button>
            ) : null}
            {actions}
            <Button asChild variant="ghost" size="sm" iconOnly>
              <Link href={href} aria-label={`Open ${visibleTitle} details`}>
                <OpenInNew aria-hidden="true" />
              </Link>
            </Button>
          </>
        }
        meta={<TaskRowMeta task={task} orgLabel={orgLabel} displayTimezone={displayTimezone} />}
      />
    </ObjectSurface>
  );
}
