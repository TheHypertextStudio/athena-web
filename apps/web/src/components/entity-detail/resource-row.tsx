'use client';

import type { AttachmentOut } from '@docket/work/attachment-contract';
import { Edit, Trash2 } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';
import Link from '@/components/docket-link';
import { ResourceLink } from '@/components/library/resource-link';
import { attachmentPresentation, PURPOSE_LABEL } from './resource-presentation';

/** Actions a person with edit rights has on one row. */
export interface ResourceRowActions {
  readonly busy: boolean;
  readonly onEdit: (resource: AttachmentOut) => void;
  readonly onRemove: (id: string) => void;
}

/** Props for {@link ResourceRow}. */
export interface ResourceRowProps {
  readonly resource: AttachmentOut;
  /** Absent for rows read from a parent record, which are edited there. */
  readonly actions?: ResourceRowActions | undefined;
}

const TITLE_CLASS =
  'text-on-surface text-body-medium block min-h-10 content-center text-left break-words whitespace-normal hover:underline';

interface ResourceTitleProps {
  readonly resource: AttachmentOut;
}

/**
 * Links to another Docket record go straight there, and a Slack thread opens in Slack because Docket
 * cannot read its messages. Everything else opens in the side panel.
 */
function ResourceTitle({ resource }: ResourceTitleProps): JSX.Element {
  if (resource.kind === 'slack_thread' && resource.url)
    return (
      <a href={resource.url} target="_blank" rel="noreferrer noopener" className={TITLE_CLASS}>
        {resource.title}
      </a>
    );
  if (resource.url?.startsWith('/'))
    return (
      <Link href={resource.url} className={TITLE_CLASS}>
        {resource.title}
      </Link>
    );
  return (
    <ResourceLink
      item={{ orgId: resource.organizationId, kind: 'attachment', id: resource.id }}
      className={TITLE_CLASS}
    >
      {resource.title}
    </ResourceLink>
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
export function ResourceRow({ resource, actions }: ResourceRowProps): JSX.Element {
  const presentation = attachmentPresentation(resource);
  // A thread's title is the message itself, so the default purpose would only add noise to it.
  const defaultThread = resource.kind === 'slack_thread' && resource.purpose === 'reference';
  const meta = [
    ...(defaultThread ? [] : [PURPOSE_LABEL[resource.purpose]]),
    presentation.label,
    ...presentation.details,
  ];
  return (
    <li className="hover:bg-surface-container-high flex min-h-14 items-start gap-3 rounded-lg px-3 py-2 transition-colors">
      <span className="bg-primary-container text-on-primary-container mt-1 flex size-8 shrink-0 items-center justify-center rounded-full @max-xs:hidden">
        <presentation.Icon aria-hidden className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <ResourceTitle resource={resource} />
        <span className="text-on-surface-variant text-label-medium flex flex-wrap gap-x-3">
          {meta.map((part) => (
            <span key={part} className="wrap-anywhere">
              {part}
            </span>
          ))}
        </span>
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
