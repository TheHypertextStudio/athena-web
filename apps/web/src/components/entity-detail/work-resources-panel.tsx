'use client';

import type { WorkResourceSubjectType } from '@docket/work/attachment-contract';
import {
  InitiativeSubjectRef,
  ProgramSubjectRef,
  ProjectSubjectRef,
  TaskSubjectRef,
} from '@docket/work/subject-ref-contract';
import { z } from 'zod';
import type { JSX } from 'react';
import { useEntityMentions } from '@/lib/use-entity-mentions';
import { useWorkResources } from '@/lib/use-work-resources';
import { ResourcesTab } from './resources-tab';

const WorkSubjectRef = z.discriminatedUnion('subjectType', [
  TaskSubjectRef,
  ProjectSubjectRef,
  ProgramSubjectRef,
  InitiativeSubjectRef,
]);

/** The record whose Resources tab is open. */
export interface WorkResourcesPanelProps {
  readonly orgId: string;
  readonly subjectType: WorkResourceSubjectType;
  readonly subjectId: string;
  readonly canEdit: boolean;
  /** The record's prose, which decides whether mentions can exist. */
  readonly description: string | null | undefined;
}

/**
 * The one Resources tab for tasks, projects, programs and initiatives.
 *
 * @remarks
 * Mount it only while the tab is showing: every read here starts when it mounts.
 */
export function WorkResourcesPanel({
  orgId,
  subjectType,
  subjectId,
  canEdit,
  description,
}: WorkResourcesPanelProps): JSX.Element {
  const data = useWorkResources(orgId, subjectType, subjectId);
  const mentions = useEntityMentions(orgId, WorkSubjectRef.parse({ subjectType, subjectId }));
  return (
    <ResourcesTab
      owner={{ orgId, subjectType, subjectId }}
      resources={data.resources}
      inherited={data.inherited}
      loading={data.loading}
      canEdit={canEdit}
      pending={data.pending}
      error={data.error}
      loadFailure={data.loadFailure}
      onAdd={data.add}
      onUpload={data.upload}
      onUpdate={data.update}
      onRemove={data.remove}
      onRetry={data.retry}
      uploading={data.uploading}
      uploadProgress={data.uploadProgress}
      mentionedExternal={mentions.external}
      mentionedEntities={mentions.entities}
      mentionsPending={mentions.isPending}
      hasProse={(description ?? '').trim().length > 0}
    />
  );
}
