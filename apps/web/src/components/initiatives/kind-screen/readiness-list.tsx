'use client';

/** The Projects under an Initiative, each with its progress and the Task to do next. */
import type {
  InitiativeReadinessOut,
  InitiativeReadinessProject,
} from '@docket/work/work-screen-contract';
import { RowProgress } from '@docket/ui/components';
import { Plus } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';
import { EntityIconGlyph } from '@/components/entity-display/entity-icon-glyph';
import { HealthLabel } from '@/components/entity-display/health';
import { PartialLoadNotice } from '@/components/feedback';
import { formatPlanningDate } from '@/components/initiatives/format-date';
import {
  type ConnectedWorkDisplayLookup,
  useConnectedWorkDisplays,
} from '@/components/initiatives/use-connected-work-displays';
import { ObjectListRow } from '@/components/objects/object-list-row';
import { api } from '@/lib/api';
import { formatCalendarDate, isoDateOf } from '@/lib/format-date';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

/** Read how far along each Project under one Initiative is. */
export function initiativeReadinessDef(orgId: string, initiativeId: string) {
  return apiQueryOptions<InitiativeReadinessOut>(
    [...queryKeys.initiative(orgId, initiativeId), 'readiness'],
    () =>
      api.v1.orgs[':orgId'].initiatives[':id'].readiness.$get({
        param: { orgId, id: initiativeId },
      }),
    'Could not load the projects.',
  );
}

/** Props for {@link ReadinessList}. */
export interface ReadinessListProps {
  readonly orgId: string;
  readonly initiativeId: string;
  readonly canEdit: boolean;
  readonly projectNoun: string;
  readonly projectPlural: string;
  readonly onCreateProject: () => void;
}

/** Props for {@link ReadinessRow}. */
interface ReadinessRowProps {
  readonly project: InitiativeReadinessProject;
  readonly initiativeId: string;
  readonly displayOf: ConnectedWorkDisplayLookup;
}

function ReadinessFacts({ project }: Pick<ReadinessRowProps, 'project'>): JSX.Element {
  const target = formatPlanningDate(
    isoDateOf(project.targetDate),
    project.targetDateResolution,
    project.targetDateFiscalYearStartMonth,
  );
  const { total, completed } = project.tasks;
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {total > 0 ? (
        <span className="flex items-center gap-2 tabular-nums">
          <RowProgress
            className="bg-surface-container-highest"
            value={(completed / total) * 100}
            label={`${project.name} tasks finished`}
          />
          {completed} of {total} {total === 1 ? 'task' : 'tasks'}
        </span>
      ) : (
        <span>No tasks yet</span>
      )}
      {target === null ? null : <span className="tabular-nums">{target}</span>}
      {project.lead === null ? null : <span>{project.lead.displayName}</span>}
      {project.health === null ? null : <HealthLabel health={project.health} />}
    </span>
  );
}

function ReadinessRow({ project, initiativeId, displayOf }: ReadinessRowProps): JSX.Element {
  const display = displayOf('project', project.id);
  const next = project.nextTask;
  const due = formatCalendarDate(isoDateOf(next?.dueDate), { month: 'short', day: 'numeric' });
  return (
    <li>
      <ObjectListRow
        object={{
          kind: 'project',
          id: project.id,
          organizationId: project.organizationId,
          title: project.name,
          meta: { initiativeId, directLink: true },
        }}
        href={`/orgs/${project.organizationId}/projects/${project.id}`}
        icon={
          <EntityIconGlyph
            subjectType={display.subjectType}
            glyph={display.glyph}
            colorKey={display.colorKey}
            customColor={display.customColor}
            size={40}
          />
        }
        surfaceId="initiative-readiness"
        className="items-start py-3"
        description={
          <span className="flex flex-col gap-1 whitespace-normal">
            <ReadinessFacts project={project} />
            {next === null ? null : (
              <span>
                Next:{' '}
                <Link
                  href={`/orgs/${project.organizationId}/tasks/${next.id}`}
                  className="text-on-surface hover:underline focus-visible:underline"
                >
                  {next.title}
                </Link>
                {due === null ? null : `, due ${due}`}
              </span>
            )}
          </span>
        }
      />
    </li>
  );
}

/** List each Project's standing, soonest target date first. */
export function ReadinessList({
  orgId,
  initiativeId,
  canEdit,
  projectNoun,
  projectPlural,
  onCreateProject,
}: ReadinessListProps): JSX.Element {
  const readiness = useApiQuery(initiativeReadinessDef(orgId, initiativeId));
  const displayOf = useConnectedWorkDisplays(orgId, true);
  const projects = readiness.data?.projects;
  return (
    <section aria-label={projectPlural} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-on-surface text-title-small">{projectPlural}</h2>
        {canEdit ? (
          <Button type="button" variant="secondary" className="gap-1.5" onClick={onCreateProject}>
            <Plus aria-hidden className="size-4" />
            Create {projectNoun.toLowerCase()}
          </Button>
        ) : null}
      </div>
      {readiness.isError ? (
        <PartialLoadNotice
          title={`${projectPlural} could not load`}
          onRetry={() => void readiness.refetch()}
        />
      ) : null}
      {projects?.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">
          No {projectPlural.toLowerCase()} yet.
        </p>
      ) : null}
      {projects !== undefined && projects.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {projects.map((project) => (
            <ReadinessRow
              key={project.id}
              project={project}
              initiativeId={initiativeId}
              displayOf={displayOf}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
