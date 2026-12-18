'use client';

import { LazyTabPanels } from '@docket/ui/primitives';
/**
 * The task page's active section: one tab panel at a time.
 *
 * @remarks
 * Only the section on screen is mounted, so what a tab reads from the network is not read until
 * someone opens that tab.
 */
import type { TaskDetail } from '@docket/work/task-model';
import type { JSX } from 'react';

import { WorkResourcesPanel } from '@/components/entity-detail/work-resources-panel';

import { TaskGraphTab } from './task-graph-tab';
import { TASK_TABS, type TaskTab } from './task-masthead-slots';
import { TaskOverviewPanel, type TaskOverviewMutations } from './task-overview-panel';
import type { DescriptionExpansion } from './use-description-expansion';

/** Props for {@link TaskSections}. */
export interface TaskSectionsProps {
  readonly tab: TaskTab;
  readonly orgId: string;
  readonly task: TaskDetail;
  readonly currentActorId: string | null;
  readonly canEdit: boolean;
  readonly canComment: boolean;
  readonly projectName: (projectId: string) => string;
  readonly mutations: TaskOverviewMutations;
  readonly expansion: DescriptionExpansion;
}

/** The section a tab id names, given what the page knows. */
function ActiveSection({ tab, ...section }: TaskSectionsProps): JSX.Element {
  const { orgId, task, canEdit } = section;
  switch (tab) {
    case 'resources':
      return (
        <WorkResourcesPanel
          orgId={orgId}
          subjectType="task"
          subjectId={task.id}
          canEdit={canEdit}
          description={task.description}
        />
      );
    case 'graph':
      return <TaskGraphTab orgId={orgId} taskId={task.id} />;
    case 'overview':
      return <TaskOverviewPanel {...section} />;
  }
}

/**
 * Render the section the task page's tab bar has selected.
 *
 * @param props - See {@link TaskSectionsProps}.
 * @returns the section's tab panel.
 */
export function TaskSections(props: TaskSectionsProps): JSX.Element {
  return (
    <LazyTabPanels values={TASK_TABS} as="section" value={props.tab} className="min-w-0">
      <ActiveSection {...props} />
    </LazyTabPanels>
  );
}
