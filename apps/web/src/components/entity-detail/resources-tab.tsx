'use client';

/**
 * The Resources tab every kind of work shares: its own links and files, what each is for, the
 * resources of the records above it, and what its prose mentions.
 */
import type {
  AttachmentOut,
  InheritedResources,
  ResourceDetailsPatch,
} from '@docket/work/attachment-contract';
import { type EntityMention } from '../../lib/contracts/mention';
import { Link as LinkIcon, Plus } from '@docket/ui/icons';
import { EmptyState, InlineBanner } from '@docket/ui/components';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';
import { useMemo, useState } from 'react';

import { SlackThreadDrawer } from '@/components/attachments/slack-thread-drawer';
import { SlackThreadRow, type SlackThreadRowData } from '@/components/attachments/slack-thread-row';
import MentionedResources from './mentioned-resources';
import { ResourceFileUpload } from './resource-file-upload';
import { LoadFailure } from '@/components/feedback';
import type { ResourceLinkInput } from '@/lib/use-work-resources';
import { ResourceAddForm } from './resource-add-form';
import { ResourceDetailsDialog } from './resource-details-dialog';
import { ResourceDropTarget } from './resource-drop';
import { InheritedResourceGroups, type InheritedGroup } from './inherited-resources';
import { ResourceRow } from './resource-row';
import { canonicalUrlKey, distinctResources, listedUrlKeys } from './resource-presentation';

/** The record whose Resources tab this is. */
export interface ResourcesOwner {
  readonly orgId: string;
  readonly subjectType: InheritedResources['subjectType'];
  readonly subjectId: string;
}

/** Props for {@link ResourcesTab}. */
export interface ResourcesTabProps {
  readonly owner: ResourcesOwner;
  readonly resources: readonly AttachmentOut[];
  /** Parent records' resources, read by reference. */
  readonly inherited?: readonly InheritedResources[];
  readonly loading?: boolean;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  /** Structured read failure, interpreted only by the shared application presentation. */
  readonly loadFailure?: unknown;
  readonly onAdd: (input: ResourceLinkInput) => Promise<unknown>;
  readonly onUpload: (file: File) => Promise<unknown>;
  readonly onUpdate: (id: string, details: ResourceDetailsPatch) => Promise<unknown>;
  readonly onRemove: (resourceId: string) => void;
  readonly onRetry?: () => void;
  readonly uploading?: boolean;
  readonly uploadProgress?: number | undefined;
  /** External references the record's prose points at. */
  readonly mentionedExternal?: readonly EntityMention[];
  /** Other Docket records the record's prose points at. */
  readonly mentionedEntities?: readonly EntityMention[];
  readonly mentionsPending?: boolean;
  /** Whether the record has prose at all; false suppresses the mentions loading state. */
  readonly hasProse?: boolean;
}

/** Ignore a rejected write whose failure the shared mutation notice already reports. */
function settle(write: Promise<unknown>): void {
  write.catch(() => undefined);
}

/** Own rows first, then each parent's rows and the prose mentions without repeating a link. */
function useDistinctSections(
  resources: readonly AttachmentOut[],
  inherited: readonly InheritedResources[],
  mentionedExternal: readonly EntityMention[],
) {
  return useMemo(() => {
    const own = distinctResources(resources);
    const shown = new Set(listedUrlKeys(own));
    const groups: InheritedGroup[] = [];
    for (const group of inherited) {
      const items = distinctResources(group.items, shown);
      for (const key of listedUrlKeys(items)) shown.add(key);
      if (items.length > 0) groups.push({ group, items });
    }
    const mentions = mentionedExternal.filter((mention) => {
      const key = canonicalUrlKey(mention.resource?.canonicalUrl);
      return key === undefined || !shown.has(key);
    });
    return { own, groups, mentions };
  }, [resources, inherited, mentionedExternal]);
}

/** Every kind of work's Resources tab. */
export function ResourcesTab(props: ResourcesTabProps): JSX.Element {
  const { owner, canEdit, pending, uploading = false } = props;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AttachmentOut | null>(null);
  const [openSlackThreadId, setOpenSlackThreadId] = useState<string | null>(null);
  const sections = useDistinctSections(
    props.resources,
    props.inherited ?? [],
    props.mentionedExternal ?? [],
  );
  const mentionedEntities = props.mentionedEntities ?? [];
  const hasOther =
    sections.groups.length > 0 || sections.mentions.length > 0 || mentionedEntities.length > 0;

  return (
    <ResourceDropTarget
      disabled={!canEdit}
      onFile={props.onUpload}
      onLink={(link) => props.onAdd({ title: link.title, url: link.url })}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-on-surface text-title-small">Resources</h2>
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-10 gap-1.5"
            onClick={() => {
              setAdding((value) => !value);
            }}
          >
            <Plus aria-hidden className="size-4" /> Add resource
          </Button>
        ) : null}
      </div>
      {adding ? (
        <ResourceAddForm
          pending={pending}
          onAdd={(input) => {
            settle(props.onAdd(input));
            setAdding(false);
          }}
        />
      ) : null}
      <OwnResources
        {...props}
        own={sections.own}
        hasOther={hasOther}
        onEdit={setEditing}
        onOpenSlackThread={setOpenSlackThreadId}
      />
      {canEdit ? (
        <ResourceFileUpload
          onUpload={(file) => {
            settle(props.onUpload(file));
          }}
          pending={pending}
          uploading={uploading}
          progress={props.uploadProgress}
        />
      ) : null}
      <InheritedResourceGroups orgId={owner.orgId} groups={sections.groups} />
      <MentionedResources
        heading="Mentioned in this record"
        mentions={sections.mentions}
        pending={props.mentionsPending ?? false}
        hasProse={props.hasProse ?? false}
      />
      <MentionedResources
        heading="Related records"
        mentions={mentionedEntities}
        pending={props.mentionsPending ?? false}
        hasProse={props.hasProse ?? false}
      />
      {props.error ? (
        <ResourceFailure
          message={props.error}
          failure={props.loadFailure}
          onRetry={props.onRetry}
        />
      ) : null}
      <ResourceDetailsDialog
        resource={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSave={props.onUpdate}
      />
      <SlackThreadDrawer
        orgId={owner.orgId}
        attachmentId={openSlackThreadId}
        open={openSlackThreadId !== null}
        onOpenChange={(open) => {
          if (!open) setOpenSlackThreadId(null);
        }}
        onUnlinked={(id) => {
          setOpenSlackThreadId(null);
          props.onRemove(id);
        }}
      />
    </ResourceDropTarget>
  );
}

interface OwnResourcesProps extends ResourcesTabProps {
  readonly own: readonly AttachmentOut[];
  readonly hasOther: boolean;
  readonly onEdit: (resource: AttachmentOut) => void;
  readonly onOpenSlackThread: (attachmentId: string) => void;
}

function readMetadataString(metadata: AttachmentOut['metadata'], key: string): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const value = metadata[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readMetadataNumber(metadata: AttachmentOut['metadata'], key: string): number {
  if (!metadata || typeof metadata !== 'object') return 0;
  const value = metadata[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function toSlackThreadRowData(resource: AttachmentOut): SlackThreadRowData {
  return {
    attachmentId: resource.id,
    channelName: readMetadataString(resource.metadata, 'channelName') ?? 'slack',
    authorDisplayName: readMetadataString(resource.metadata, 'authorDisplayName'),
    timestamp:
      readMetadataString(resource.metadata, 'threadTs') ??
      readMetadataString(resource.metadata, 'timestamp') ??
      resource.createdAt,
    replyCount: readMetadataNumber(resource.metadata, 'replyCount'),
    snippet: readMetadataString(resource.metadata, 'snippet') ?? resource.title,
  };
}

function OwnResources({
  own,
  hasOther,
  loading = false,
  error,
  canEdit,
  pending,
  uploading = false,
  onEdit,
  onRemove,
  onOpenSlackThread,
}: OwnResourcesProps): JSX.Element | null {
  if (loading)
    return (
      <p className="text-on-surface-variant bg-surface-container-low text-body-medium rounded-xl px-4 py-8 text-center">
        Loading resources…
      </p>
    );
  if (own.length === 0)
    return hasOther || error ? null : (
      <EmptyState icon={LinkIcon} title="No resources yet" frame="none" />
    );
  const actions = canEdit ? { busy: pending || uploading, onEdit, onRemove } : undefined;
  return (
    <ul className="bg-surface-container-low rounded-xl p-2">
      {own.map((resource) =>
        resource.kind === 'slack_thread' ? (
          <li key={resource.id}>
            <SlackThreadRow thread={toSlackThreadRowData(resource)} onOpen={onOpenSlackThread} />
          </li>
        ) : (
          <ResourceRow key={resource.id} resource={resource} actions={actions} />
        ),
      )}
    </ul>
  );
}

interface ResourceFailureProps {
  readonly message: string;
  readonly failure: unknown;
  readonly onRetry: (() => void) | undefined;
}

function ResourceFailure({ message, failure, onRetry }: ResourceFailureProps): JSX.Element {
  if (failure !== undefined && failure !== null)
    return <LoadFailure title="Resources" error={failure} onRetry={onRetry} size="panel" />;
  return (
    <InlineBanner
      tone="critical"
      title={message}
      {...(onRetry ? { action: { label: 'Try again', onSelect: onRetry } } : {})}
    />
  );
}
