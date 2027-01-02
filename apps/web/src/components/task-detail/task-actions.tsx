'use client';

/**
 * The task masthead's actions: the time estimate, track time, and the overflow menu.
 *
 * @remarks
 * The timer is the one primary action. It is deliberately unconditional on workflow state and on
 * edit rights: time tracking is the viewer's own record of what they did, so it is not a content
 * mutation, and a task being blocked, done, or someone else's does not stop a person having spent
 * real time on it.
 *
 * The time estimate sits beside it, as Sunsama pairs planned time with the timer: how long the task
 * should take next to how long it has taken. It is edited only here, and only with edit rights.
 *
 * The overflow menu holds only what has no better home on the page: expanding the description,
 * copying the link, and deleting. Properties are edited where they are shown, so the menu carries
 * no duplicate of any of them.
 */
import type { TaskDetail } from '@docket/work/task-model';
import { Copy, Ellipsis, NotePen, Trash2 } from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@docket/ui/primitives';
import type { JSX } from 'react';

import { copyObjects } from '@/components/actions/copy-object-action';
import { useCopyOutcome } from '@/components/clipboard';
import { EstimateTimePicker } from '@/components/pickers/estimate-time-picker';
import { WorkTemplateHeader } from '@/components/templates/work-template-header';
import { TaskTimerButton } from '@/components/time-tracking';
import { canWriteClipboard } from '@/lib/clipboard/write';
import type { TaskMutations } from '@/lib/use-task-mutations';

import { TaskDeleteDialog, type TaskDeletePrompt, useTaskDeletePrompt } from './task-delete-dialog';
import type { DescriptionExpansion } from './use-description-expansion';

/** Props for {@link TaskOverflowMenu}. */
export interface TaskOverflowMenuProps {
  readonly orgId: string;
  readonly task: TaskDetail;
  readonly canEdit: boolean;
  readonly canManage: boolean;
  readonly expansion: DescriptionExpansion;
  /** The prompt the Delete item opens; nothing is removed until it is confirmed. */
  readonly deletePrompt: TaskDeletePrompt;
}

/**
 * The overflow menu: expand the description, copy the link, delete the task.
 *
 * @param props - See {@link TaskOverflowMenuProps}.
 * @returns the menu, or nothing when the viewer has none of its actions.
 */
export function TaskOverflowMenu({
  orgId,
  task,
  canEdit,
  canManage,
  expansion,
  deletePrompt,
}: TaskOverflowMenuProps): JSX.Element | null {
  const reportOutcome = useCopyOutcome();
  const canCopy = canWriteClipboard();
  const copyLink = async (): Promise<void> => {
    const object = { kind: 'task', id: task.id, organizationId: orgId, title: task.title } as const;
    await copyObjects([object], reportOutcome);
  };
  if (!canEdit && !canCopy && !canManage) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" iconOnly aria-label="Task actions">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="md">
        {canEdit ? (
          <DropdownMenuItem disabled={expansion.pending} onSelect={expansion.expand}>
            <NotePen className="size-4" />
            Expand description
          </DropdownMenuItem>
        ) : null}
        {canCopy ? (
          <DropdownMenuItem
            onSelect={() => {
              void copyLink();
            }}
          >
            <Copy className="size-4" />
            Copy link
          </DropdownMenuItem>
        ) : null}
        {canManage ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              destructive
              onSelect={() => {
                deletePrompt.onOpenChange(true);
              }}
            >
              <Trash2 className="size-4" />
              Delete task
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Props for {@link TaskActions}. */
export interface TaskActionsProps {
  readonly orgId: string;
  readonly task: TaskDetail;
  readonly canEdit: boolean;
  readonly canManage: boolean;
  readonly mutations: Pick<
    TaskMutations,
    'resetDelete' | 'deleteTask' | 'deletePending' | 'deleteError' | 'patchTask'
  >;
  readonly expansion: DescriptionExpansion;
}

/** Props for {@link TaskTimeEstimate}. */
interface TaskTimeEstimateProps {
  readonly task: TaskDetail;
  readonly canEdit: boolean;
  readonly onPatch: TaskMutations['patchTask'];
}

/** The task's time estimate, editable with edit rights and absent when unset without them. */
function TaskTimeEstimate({ task, canEdit, onPatch }: TaskTimeEstimateProps): JSX.Element | null {
  const value = task.estimateMinutes ?? null;
  if (!canEdit && value === null) return null;
  return (
    <EstimateTimePicker
      value={value}
      onChange={(estimateMinutes) => {
        onPatch({ estimateMinutes });
      }}
      readOnly={!canEdit}
      placeholder="Estimate"
      triggerControlSize="sm"
      // An unset estimate is its glyph alone on a narrow pane; a set one still shows its time.
      triggerClassName={
        value === null
          ? 'rounded-corner-full @max-[36rem]:[&>span:last-child]:sr-only'
          : 'rounded-corner-full'
      }
    />
  );
}

/**
 * Render the masthead's action group, with the prompt that confirms a delete.
 *
 * @param props - See {@link TaskActionsProps}.
 * @returns the timer button beside the overflow menu containing template and task actions.
 */
export function TaskActions({
  orgId,
  task,
  canEdit,
  canManage,
  mutations,
  expansion,
}: TaskActionsProps): JSX.Element {
  const reportOutcome = useCopyOutcome();
  const canCopy = canWriteClipboard();
  const deletePrompt = useTaskDeletePrompt(mutations.resetDelete);
  const copyLink = async (): Promise<void> => {
    const object = { kind: 'task', id: task.id, organizationId: orgId, title: task.title } as const;
    await copyObjects([object], reportOutcome);
  };
  return (
    <>
      <ControlGroup controlSize="sm" className="@max-[36rem]:[&_[data-timer-word]]:hidden">
        <TaskTimeEstimate task={task} canEdit={canEdit} onPatch={mutations.patchTask} />
        <TaskTimerButton taskId={task.id} title={task.title} emphasis="prominent" />
        <WorkTemplateHeader
          orgId={orgId}
          kind="task"
          work={task}
          canEdit={canEdit}
          presentation="menu"
          menuLabel="Task actions"
          menuItems={
            canEdit || canCopy || canManage ? (
              <>
                {canEdit ? (
                  <DropdownMenuItem disabled={expansion.pending} onSelect={expansion.expand}>
                    <NotePen className="size-4" />
                    Expand description
                  </DropdownMenuItem>
                ) : null}
                {canCopy ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      void copyLink();
                    }}
                  >
                    <Copy className="size-4" />
                    Copy link
                  </DropdownMenuItem>
                ) : null}
                {canManage ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      destructive
                      onSelect={() => {
                        deletePrompt.onOpenChange(true);
                      }}
                    >
                      <Trash2 className="size-4" />
                      Delete task
                    </DropdownMenuItem>
                  </>
                ) : null}
              </>
            ) : undefined
          }
        />
      </ControlGroup>
      <TaskDeleteDialog orgId={orgId} prompt={deletePrompt} mutations={mutations} />
    </>
  );
}
