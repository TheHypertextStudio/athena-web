'use client';

import type { AttachmentOut } from '@docket/work/attachment-contract';
import { Edit, Trash2 } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';
import Link from '@/components/docket-link';
import { attachmentPresentation, fileViewer, PURPOSE_LABEL } from './resource-presentation';

/** Where a resource's files open; the owning record decides the URLs. */
export interface ResourceFileLinks {
  readonly download: (id: string) => string;
  readonly view: (id: string) => string;
}

/** Actions a person with edit rights has on one row. */
export interface ResourceRowActions {
  readonly busy: boolean;
  readonly onEdit: (resource: AttachmentOut) => void;
  readonly onRemove: (id: string) => void;
}

/** Props for {@link ResourceRow}. */
export interface ResourceRowProps {
  readonly resource: AttachmentOut;
  readonly files: ResourceFileLinks;
  readonly onViewImage: (resource: AttachmentOut) => void;
  /** Absent for rows read from a parent record, which are edited there. */
  readonly actions?: ResourceRowActions | undefined;
}

const TITLE_CLASS =
  'text-on-surface text-body-medium block min-h-10 content-center text-left break-words whitespace-normal hover:underline';

interface ResourceTitleProps {
  readonly resource: AttachmentOut;
  readonly files: ResourceFileLinks;
  readonly onViewImage: (resource: AttachmentOut) => void;
}

function FileTitle({ resource, files, onViewImage }: ResourceTitleProps): JSX.Element {
  switch (fileViewer(resource)) {
    case 'image':
      return (
        <button
          type="button"
          className={TITLE_CLASS}
          onClick={() => {
            onViewImage(resource);
          }}
        >
          {resource.title}
        </button>
      );
    case 'pdf':
      return (
        <a
          href={files.view(resource.id)}
          target="_blank"
          rel="noopener noreferrer"
          className={TITLE_CLASS}
        >
          {resource.title}
        </a>
      );
    case 'download':
      return (
        <a
          href={files.download(resource.id)}
          download
          aria-label={`Download ${resource.title}`}
          className={TITLE_CLASS}
        >
          {resource.title}
        </a>
      );
  }
}

function ResourceTitle(props: ResourceTitleProps): JSX.Element {
  const { resource } = props;
  if (resource.kind === 'file') return <FileTitle {...props} />;
  if (resource.url === null)
    return <span className="text-on-surface text-body-medium block">{resource.title}</span>;
  if (resource.url.startsWith('/'))
    return (
      <Link href={resource.url} className={TITLE_CLASS}>
        {resource.title}
      </Link>
    );
  return (
    <a href={resource.url} target="_blank" rel="noreferrer" className={TITLE_CLASS}>
      {resource.title}
    </a>
  );
}

interface RowActionsProps {
  readonly resource: AttachmentOut;
  readonly actions: ResourceRowActions;
}

function RowActions({ resource, actions }: RowActionsProps): JSX.Element {
  return (
    <span className="flex shrink-0 items-center">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="min-h-10 min-w-10"
        aria-label={`Edit ${resource.title}`}
        disabled={actions.busy}
        onClick={() => {
          actions.onEdit(resource);
        }}
      >
        <Edit aria-hidden className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="min-h-10 min-w-10"
        aria-label={`Remove ${resource.title}`}
        disabled={actions.busy}
        onClick={() => {
          actions.onRemove(resource.id);
        }}
      >
        <Trash2 aria-hidden className="size-4" />
      </Button>
    </span>
  );
}

/** One resource: what it is, what it is for, and why it matters here. */
export function ResourceRow({
  resource,
  files,
  onViewImage,
  actions,
}: ResourceRowProps): JSX.Element {
  const presentation = attachmentPresentation(resource);
  const meta = [PURPOSE_LABEL[resource.purpose], presentation.label, presentation.detail]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="hover:bg-surface-container-high flex min-h-14 items-start gap-3 rounded-lg px-3 py-2 transition-colors">
      <span className="bg-primary-container text-on-primary-container mt-1 flex size-8 shrink-0 items-center justify-center rounded-full @max-xs:hidden">
        <presentation.Icon aria-hidden className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <ResourceTitle resource={resource} files={files} onViewImage={onViewImage} />
        <span className="text-on-surface-variant text-label-medium block truncate">{meta}</span>
        {resource.note ? (
          <span className="text-on-surface text-body-small mt-1 block wrap-anywhere whitespace-pre-wrap">
            {resource.note}
          </span>
        ) : null}
      </span>
      {actions ? <RowActions resource={resource} actions={actions} /> : null}
    </li>
  );
}
