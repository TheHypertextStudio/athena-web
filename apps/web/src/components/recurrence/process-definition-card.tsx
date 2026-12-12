'use client';

import type {
  ProcessDefinitionCreate,
  ProcessDefinitionDetailOut,
  ProcessDefinitionUpdate,
  RecurrenceSeriesDetailOut,
} from '@/lib/contracts/recurrence';
import { RefreshCw } from '@docket/ui/icons';
import { Badge, Button, Field, Input, Skeleton, Textarea } from '@docket/ui/primitives';
import { useEffect, useState, type JSX, type SyntheticEvent } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

/** Props for {@link MaterializeSeriesButton}. */
export interface MaterializeSeriesButtonProps {
  readonly orgId: string;
  readonly seriesId: string;
  readonly seriesStatus: RecurrenceSeriesDetailOut['status'];
}

/** Trigger immediate generation of the next occurrence in a recurrence series. */
export function MaterializeSeriesButton({
  orgId,
  seriesId,
  seriesStatus,
}: MaterializeSeriesButtonProps): JSX.Element | null {
  const key = queryKeys.recurrenceSeriesDetail(orgId, seriesId);
  const materialize = useApiMutation<RecurrenceSeriesDetailOut, undefined>({
    mutationFn: () =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['recurrence-series'][':id'].materialize.$post({
            param: { orgId, id: seriesId },
            json: {},
          }),
        'Could not materialize the next occurrence.',
      ),
    invalidateKeys: [key, queryKeys.recurrenceSeries(orgId)],
  });

  if (seriesStatus === 'ended') return null;
  return (
    <Button
      variant="secondary"
      onClick={() => {
        materialize.mutate(undefined);
      }}
      disabled={materialize.isPending}
    >
      <RefreshCw className="size-4" />
      {materialize.isPending ? 'Generating…' : 'Run now'}
    </Button>
  );
}

/** Props for {@link RecurrenceScheduleSection}. */
export interface RecurrenceScheduleSectionProps {
  readonly revisions: RecurrenceSeriesDetailOut['revisions'];
  readonly summarize: (trigger: RecurrenceSeriesDetailOut['trigger']) => string;
  readonly formatDate: (value: string) => string;
}

/** Render the ordered revision history for a recurrence series. */
export function RecurrenceScheduleSection({
  revisions,
  summarize,
  formatDate,
}: RecurrenceScheduleSectionProps): JSX.Element {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="schedule-history-heading">
      <div className="flex items-center justify-between gap-3">
        <h2 id="schedule-history-heading" className="text-title-medium text-on-surface">
          Schedule history
        </h2>
        <span className="text-label-medium text-on-surface-variant tabular-nums">
          {revisions.length} version{revisions.length === 1 ? '' : 's'}
        </span>
      </div>
      <ol className="flex flex-col gap-1 overflow-hidden rounded-xl">
        {[...revisions].reverse().map((revision, index) => (
          <li
            key={revision.id}
            className="bg-surface-container-low flex flex-wrap items-start justify-between gap-3 px-4 py-3"
          >
            <div>
              <p className="text-body-medium text-on-surface">
                Version {revision.number}
                {index === 0 ? ' (Current)' : ''}
              </p>
              <p className="text-body-medium text-on-surface-variant">
                From {formatDate(revision.effectiveFrom)}
              </p>
            </div>
            <p className="text-body-medium text-on-surface-variant max-w-md text-right">
              {summarize(revision.trigger)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface ProcessBlueprintFormProps {
  readonly definition: ProcessDefinitionDetailOut;
  readonly name: string;
  readonly description: string;
  readonly savingMeta: boolean;
  readonly publishingRevision: boolean;
  readonly onNameChange: (value: string) => void;
  readonly onDescriptionChange: (value: string) => void;
  readonly onSaveMeta: (payload: ProcessDefinitionUpdate) => void;
  readonly onPublishRevision: (payload: ProcessDefinitionCreate) => void;
}

function ProcessBlueprintForm({
  definition,
  name,
  description,
  savingMeta,
  publishingRevision,
  onNameChange,
  onDescriptionChange,
  onSaveMeta,
  onPublishRevision,
}: ProcessBlueprintFormProps): JSX.Element {
  function handleSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') return;
    const trimmedDescription = description.trim();
    onSaveMeta({
      name: trimmed,
      description: trimmedDescription === '' ? null : trimmedDescription,
    });
  }

  function handlePublish(): void {
    const rev = definition.revision;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const nextDescription =
      trimmedDesc !== '' ? trimmedDesc : (definition.description ?? undefined);
    onPublishRevision({
      name: trimmedName !== '' ? trimmedName : definition.name,
      ...(nextDescription !== undefined ? { description: nextDescription } : {}),
      creationMode: rev.creationMode,
      ...(rev.project ? { project: rev.project } : {}),
      milestones: rev.milestones,
      tasks: rev.tasks,
      dependencies: rev.dependencies,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3">
      <Field label="Blueprint name">
        <Input
          value={name}
          maxLength={120}
          onChange={(e) => {
            onNameChange(e.target.value);
          }}
        />
      </Field>
      <Field label="Description">
        <Textarea
          rows={2}
          value={description}
          onChange={(e) => {
            onDescriptionChange(e.target.value);
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="secondary" disabled={!name.trim() || savingMeta}>
          {savingMeta ? 'Saving…' : 'Save blueprint details'}
        </Button>
        <Button type="button" variant="ghost" disabled={publishingRevision} onClick={handlePublish}>
          {publishingRevision ? 'Publishing…' : 'Publish new revision'}
        </Button>
      </div>
    </form>
  );
}

/** Props for {@link ProcessDefinitionCard}. */
export interface ProcessDefinitionCardProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Reusable process definition backing the recurrence series. */
  readonly definitionId: string;
}

/** Edit reusable process metadata and publish new immutable revisions from existing steps. */
function useProcessDefinitionState(orgId: string, definitionId: string) {
  const key = queryKeys.processDefinition(orgId, definitionId);
  const definitionQ = useApiQuery(
    apiQueryOptions(
      key,
      () =>
        api.v1.orgs[':orgId']['process-definitions'][':id'].$get({
          param: { orgId, id: definitionId },
        }),
      'Could not load the process blueprint.',
    ),
  );
  const updateMeta = useApiMutation<ProcessDefinitionDetailOut, ProcessDefinitionUpdate>({
    mutationFn: (json) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['process-definitions'][':id'].$patch({
            param: { orgId, id: definitionId },
            json,
          }),
        'Could not update process details.',
      ),
    invalidateKeys: [key, queryKeys.processDefinitions(orgId)],
    failureTitle: 'Could not update process details.',
  });
  const publishRevision = useApiMutation<ProcessDefinitionDetailOut, ProcessDefinitionCreate>({
    mutationFn: (json) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['process-definitions'][':id'].revisions.$post({
            param: { orgId, id: definitionId },
            json,
          }),
        'Could not publish a new revision.',
      ),
    invalidateKeys: [key, queryKeys.processDefinitions(orgId)],
    failureTitle: 'Could not publish a new revision.',
  });
  return { definitionQ, updateMeta, publishRevision };
}

/** Show a recurring process's details, with controls to edit them and publish a new revision. */
export function ProcessDefinitionCard({
  orgId,
  definitionId,
}: ProcessDefinitionCardProps): JSX.Element {
  const { definitionQ, updateMeta, publishRevision } = useProcessDefinitionState(
    orgId,
    definitionId,
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (!definitionQ.data) return;
    setName(definitionQ.data.name);
    setDescription(definitionQ.data.description ?? '');
  }, [definitionQ.data]);

  if (definitionQ.isPending) {
    // placeholder: the reusable process blueprint name, description, and latest revision badge.
    return <Skeleton className="h-36 w-full rounded-xl" />;
  }
  if (definitionQ.isError) {
    return <QueryLoadFailure title="Process blueprint" query={definitionQ} />;
  }

  return (
    <section
      className="bg-surface-container-low flex flex-col gap-4 rounded-xl p-4"
      aria-labelledby="process-blueprint-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="process-blueprint-heading" className="text-title-small text-on-surface">
            Process blueprint
          </h2>
          <p className="text-body-medium text-on-surface-variant">
            Update metadata or snapshot a fresh immutable revision for future occurrences.
          </p>
        </div>
        <Badge variant="outline">Revision {definitionQ.data.latestRevisionNumber}</Badge>
      </div>
      <ProcessBlueprintForm
        definition={definitionQ.data}
        name={name}
        description={description}
        savingMeta={updateMeta.isPending}
        publishingRevision={publishRevision.isPending}
        onNameChange={setName}
        onDescriptionChange={setDescription}
        onSaveMeta={(payload) => {
          updateMeta.mutate(payload);
        }}
        onPublishRevision={(payload) => {
          publishRevision.mutate(payload);
        }}
      />
    </section>
  );
}
