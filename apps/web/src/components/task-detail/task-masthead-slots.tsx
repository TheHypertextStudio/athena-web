'use client';

/**
 * The pieces the task page hands to `EntityDetailLayout`'s slots.
 *
 * @remarks
 * Each is a small component rather than inline JSX so the page composes the layout in one screen
 * and each slot can hold its own hooks: the glyph reads and writes its own display record, the
 * print summary resolves its own status name.
 */
import type { MemberOut } from '@docket/identity-access/member-contract';
import type { TaskDetail } from '@docket/work/task-model';
import { FileText, Library, Workflow } from '@docket/ui/icons';
import { Tabs, type TabsItem } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { EditableTitle } from '@/components/editor/editable-title';
import { EntityIconPicker } from '@/components/entity-display/entity-icon-picker';
import { useEntityDisplay } from '@/components/entity-display/use-entity-display';
import { useWorkStatus } from '@/components/entity-display/use-work-status';
import { DetailPrintSummary } from '@/components/views/detail-print-summary';
import { formatCalendarDate } from '@/lib/format-date';
import { formatEstimate } from '@/lib/format-estimate';
import type { TaskPatch } from '@/lib/use-task-mutations';

/** The section ids in tab order, Overview first, as `useDetailTab` reads them. */
export const TASK_TABS = ['overview', 'resources', 'graph'] as const;

/** The task page's sections. */
export type TaskTab = (typeof TASK_TABS)[number];

const TASK_TAB_LABEL: Readonly<Record<TaskTab, string>> = {
  overview: 'Overview',
  resources: 'Resources',
  graph: 'Graph',
};

const TASK_TAB_ICON: Readonly<Record<TaskTab, JSX.Element>> = {
  overview: <FileText aria-hidden className="size-3.5 shrink-0" />,
  resources: <Library aria-hidden className="size-3.5 shrink-0" />,
  graph: <Workflow aria-hidden className="size-3.5 shrink-0" />,
};

/** The content destinations in stable tab order. */
const TASK_TAB_ITEMS: readonly TabsItem[] = TASK_TABS.map((value) => ({
  value,
  label: TASK_TAB_LABEL[value],
  icon: TASK_TAB_ICON[value],
}));

/** Props for {@link TaskIcon}. */
export interface TaskIconProps {
  readonly orgId: string;
  readonly taskId: string;
  readonly title: string;
  readonly canEdit: boolean;
  readonly size?: number | undefined;
}

/**
 * The task's inline glyph for the masthead: rendered only after someone customizes it.
 *
 * @param props - See {@link TaskIconProps}.
 * @returns the customized icon picker, or `null` when the task uses its default glyph.
 */
export function TaskInlineIcon({
  orgId,
  taskId,
  title,
  canEdit,
}: TaskIconProps): JSX.Element | null {
  const entityDisplay = useEntityDisplay({
    organizationId: orgId,
    subjectType: 'task',
    subjectId: taskId,
    errorMessage: 'Could not load this task’s icon.',
  });
  if (!entityDisplay.display.customized) return null;
  return (
    <EntityIconPicker
      display={entityDisplay.display}
      workspaceId={orgId}
      entityName={title}
      editable={canEdit}
      pending={entityDisplay.mutation.isPending}
      loading={entityDisplay.loading}
      size={28}
      onChange={(glyph, colorKey, customColor) => {
        entityDisplay.mutation.mutate({ glyph, colorKey, customColor });
      }}
    />
  );
}

/**
 * The task's glyph: its icon and colour, editable by anyone who can edit the task.
 *
 * @param props - See {@link TaskIconProps}.
 * @returns the icon picker control.
 */
export function TaskIcon({ orgId, taskId, title, canEdit, size = 32 }: TaskIconProps): JSX.Element {
  const entityDisplay = useEntityDisplay({
    organizationId: orgId,
    subjectType: 'task',
    subjectId: taskId,
    errorMessage: 'Could not load this task’s icon.',
  });
  return (
    <EntityIconPicker
      display={entityDisplay.display}
      workspaceId={orgId}
      entityName={title}
      editable={canEdit}
      pending={entityDisplay.mutation.isPending}
      loading={entityDisplay.loading}
      size={size}
      onChange={(glyph, colorKey, customColor) => {
        entityDisplay.mutation.mutate({ glyph, colorKey, customColor });
      }}
    />
  );
}

/** Props for {@link TaskTitle}. */
export interface TaskTitleProps {
  readonly title: string;
  readonly canEdit: boolean;
  readonly onPatch: (patch: TaskPatch) => void;
}

/**
 * The task's title, edited in place. The layout owns its type, so it carries no size class.
 *
 * @param props - See {@link TaskTitleProps}.
 * @returns the inline-editable title.
 */
export function TaskTitle({ title, canEdit, onPatch }: TaskTitleProps): JSX.Element {
  return (
    <EditableTitle
      value={title}
      onSave={(next) => {
        onPatch({ title: next });
      }}
      canEdit={canEdit}
      ariaLabel="Task title"
    />
  );
}

/** Props for {@link TaskTabs}. */
export interface TaskTabsProps {
  readonly tab: TaskTab;
  readonly onTabChange: (tab: TaskTab) => void;
}

/**
 * The task page's underline tab bar.
 *
 * @param props - See {@link TaskTabsProps}.
 * @returns the tab bar, which overflows into a named menu when the pane is narrow.
 */
export function TaskTabs({ tab, onTabChange }: TaskTabsProps): JSX.Element {
  return (
    <Tabs
      variant="primary"
      density="compact"
      value={tab}
      onValueChange={(value) => {
        onTabChange(value as TaskTab);
      }}
      label="Task sections"
      items={TASK_TAB_ITEMS}
    />
  );
}

/** Props for {@link TaskPrintSummary}. */
export interface TaskPrintSummaryProps {
  readonly task: TaskDetail;
  /** The roster the assignee is named from; empty before it loads. */
  readonly members: readonly MemberOut[];
  /** The project's name, or `null` for a task in none. */
  readonly projectName: string | null;
}

/**
 * The static brief the task prints as, in place of its interactive page.
 *
 * @param props - See {@link TaskPrintSummaryProps}.
 * @returns the printable summary with status, priority, assignee, project, due date, and estimates.
 */
export function TaskPrintSummary({
  task,
  members,
  projectName,
}: TaskPrintSummaryProps): JSX.Element {
  const status = useWorkStatus('task', task.state);
  const assignee = members.find((member) => member.actorId === task.assigneeId);
  return (
    <DetailPrintSummary
      title={task.title}
      description={task.description}
      properties={[
        { label: 'Status', value: status.name },
        { label: 'Priority', value: task.priority },
        { label: 'Assignee', value: assignee?.displayName ?? '—' },
        { label: 'Project', value: projectName ?? '—' },
        { label: 'Due', value: formatCalendarDate(task.dueDate) ?? '—' },
        { label: 'Estimate', value: task.estimate?.toString() ?? '—' },
        { label: 'Time estimate', value: formatEstimate(task.estimateMinutes) ?? '—' },
      ]}
    />
  );
}
