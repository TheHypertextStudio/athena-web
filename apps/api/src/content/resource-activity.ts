/** Activity entries for resources being added to or removed from work. */
import type { AttachmentKind } from '@docket/work/attachment-contract';

/** What a reader calls each kind of resource, as in "added the link …". */
const RESOURCE_KIND_LABELS: Readonly<Record<AttachmentKind, string>> = {
  url: 'link',
  file: 'file',
  email: 'email',
  athena_email: 'email',
  calendar_event: 'calendar event',
  slack_thread: 'Slack message',
};

/** A `resource` change as recorded in a task's activity. */
export interface ResourceChange {
  readonly field: 'resource';
  /** The kind of resource, in a reader's words. */
  readonly label: string;
  readonly from: string | null;
  readonly to: string | null;
}

/**
 * Record a resource being added (`from` null) or removed (`to` null), naming what kind it is.
 *
 * @param kind - The attachment's kind.
 * @param from - The removed resource's title, or null for an addition.
 * @param to - The added resource's title, or null for a removal.
 * @returns The change entry for the activity feed and audit log.
 */
export function resourceChange(
  kind: AttachmentKind,
  from: string | null,
  to: string | null,
): ResourceChange {
  return { field: 'resource', label: RESOURCE_KIND_LABELS[kind], from, to };
}
