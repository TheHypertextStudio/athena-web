'use client';

/**
 * The trail above a task's title: where it sits, one link per level.
 *
 * @remarks
 * A task lives in a project (or in none) and, when it is a subtask, under a parent task. The trail
 * names each of those and links to it, project first. It states place only; the task's own title
 * is the page heading below it.
 */
import { ChevronLeft } from '@docket/ui/icons';
import { focusRing } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';
import { useApiQuery } from '@/lib/query';
import { taskDetailDef } from '@/lib/use-task-detail';

/** Props for {@link TaskBreadcrumb}. */
export interface TaskBreadcrumbProps {
  readonly orgId: string;
  /** The task's project, or `null` when it has none. */
  readonly projectId: string | null;
  /** The project's display name, or `null` when the task has none. */
  readonly projectName: string | null;
  /** The workspace's noun for a project, for the task that has none. */
  readonly projectLabel: string;
  /** The task's parent, when it is a subtask. */
  readonly parentTaskId: string | null;
}

/** The parent task's link, titled from the task read that a list has usually already warmed. */
function ParentLink({
  orgId,
  parentTaskId,
}: {
  readonly orgId: string;
  readonly parentTaskId: string;
}): JSX.Element {
  const parent = useApiQuery(taskDetailDef(orgId, parentTaskId));
  return (
    <Link
      href={`/orgs/${orgId}/tasks/${parentTaskId}`}
      className={`${focusRing} hover:text-on-surface inline-flex min-h-5 min-w-0 items-center pointer-coarse:min-h-10`}
    >
      <span className="truncate">{parent.data?.title ?? 'Parent task'}</span>
    </Link>
  );
}

/**
 * Render the task's breadcrumb.
 *
 * @param props - See {@link TaskBreadcrumbProps}.
 * @returns the labelled trail.
 */
export function TaskBreadcrumb({
  orgId,
  projectId,
  projectName,
  projectLabel,
  parentTaskId,
}: TaskBreadcrumbProps): JSX.Element {
  return (
    <nav
      aria-label="Breadcrumb"
      className="no-print text-on-surface-variant text-body-medium flex min-w-0 items-center gap-1"
    >
      <Link
        href={projectId ? `/orgs/${orgId}/projects/${projectId}` : `/orgs/${orgId}/tasks`}
        className={`${focusRing} hover:text-on-surface inline-flex min-h-5 min-w-0 items-center gap-1.5 pointer-coarse:min-h-10`}
      >
        <ChevronLeft className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{projectName ?? `No ${projectLabel.toLowerCase()}`}</span>
      </Link>
      {parentTaskId ? (
        <>
          <span aria-hidden className="text-on-surface-variant/60">
            /
          </span>
          <ParentLink orgId={orgId} parentTaskId={parentTaskId} />
        </>
      ) : null}
    </nav>
  );
}
