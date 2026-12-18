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

import MentionedResources from './mentioned-resources';
import { ResourceFileUpload } from './resource-file-upload';
import { LoadFailure } from '@/components/feedback';
import type { ResourceLinkInput } from '@/lib/use-work-resources';
import { workResourceFileHref } from '@/lib/use-work-resources';
import { ResourceAddForm } from './resource-add-form';
import { ResourceDetailsDialog } from './resource-details-dialog';
import { ResourceDropTarget } from './resource-drop';
import { ResourceImageViewer, type ViewedImage } from './resource-image-viewer';
import { InheritedResourceGroups, type InheritedGroup } from './inherited-resources';
import { ResourceRow, type ResourceFileLinks } from './resource-row';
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

function ownerFiles(owner: ResourcesOwner): ResourceFileLinks {
  return {
    download: (id) => workResourceFileHref(owner.orgId, owner.subjectType, owner.subjectId, id),
    view: (id) => workResourceFileHref(owner.orgId, owner.subjectType, owner.subjectId, id, true),
  };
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
  const [viewing, setViewing] = useState<ViewedImage | null>(null);
  const sections = useDistinctSections(
    props.resources,
    props.inherited ?? [],
    props.mentionedExternal ?? [],
  );
  const files = ownerFiles(owner);
  const mentionedEntities = props.mentionedEntities ?? [];
  const hasOther =
    sections.groups.length > 0 || sections.mentions.length > 0 || mentionedEntities.length > 0;
  const viewImage = (resource: AttachmentOut, links: ResourceFileLinks): void => {
    setViewing({
      title: resource.title,
      viewHref: links.view(resource.id),
      downloadHref: links.download(resource.id),
    });
  };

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
        files={files}
        hasOther={hasOther}
        onEdit={setEditing}
        onViewImage={(resource) => {
          viewImage(resource, files);
        }}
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
      <InheritedResourceGroups
        orgId={owner.orgId}
        groups={sections.groups}
        onViewImage={(resource, group) => {
          viewImage(resource, {
            download: (id) =>
              workResourceFileHref(owner.orgId, group.subjectType, group.subjectId, id),
            view: (id) =>
              workResourceFileHref(owner.orgId, group.subjectType, group.subjectId, id, true),
          });
        }}
      />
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
      <ResourceImageViewer
        image={viewing}
        onClose={() => {
          setViewing(null);
        }}
      />
    </ResourceDropTarget>
  );
}

interface OwnResourcesProps extends ResourcesTabProps {
  readonly own: readonly AttachmentOut[];
  readonly files: ResourceFileLinks;
  readonly hasOther: boolean;
  readonly onEdit: (resource: AttachmentOut) => void;
  readonly onViewImage: (resource: AttachmentOut) => void;
}

function OwnResources({
  own,
  files,
  hasOther,
  loading = false,
  error,
  canEdit,
  pending,
  uploading = false,
  onEdit,
  onRemove,
  onViewImage,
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
      {own.map((resource) => (
        <ResourceRow
          key={resource.id}
          resource={resource}
          files={files}
          onViewImage={onViewImage}
          actions={actions}
        />
      ))}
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
