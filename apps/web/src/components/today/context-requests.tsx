'use client';

/**
 * `today/context-requests` — teammates asking the signed-in person for context.
 *
 * @remarks
 * A request is a message from one person to another, so it reads and is answered like one: who
 * asked, their question as the row's title, what it is about, and a reply box right under it. The
 * reply is written in the row so the question and everything it refers to stay in view.
 */
import { ActorAvatar, EntityList, EntityListRow, RowMeta } from '@docket/ui/components';
import { Button, Row, Stack, Textarea } from '@docket/ui/primitives';
import { type JSX, useRef, useState } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { useAutosizeTextarea } from '@/components/editor/use-autosize-textarea';
import { OrgChip } from '@/components/org-chip';

import type { ContextRequestItem } from './needs-you-items';
import type { NeedsYouActions } from './use-needs-you-actions';

const ANSWER_LIMIT = 10_000;

/** Props for {@link ContextRequests}. */
export interface ContextRequestsProps {
  readonly heading: string;
  readonly requests: readonly ContextRequestItem[];
  readonly orgName: (orgId: string) => string;
  readonly actions: NeedsYouActions;
}

/** Props for {@link ReplyBox}. */
interface ReplyBoxProps {
  readonly request: ContextRequestItem;
  readonly actions: NeedsYouActions;
}

/** Write back to the person who asked. A reply that fails to send stays in the box. */
function ReplyBox({ request, actions }: ReplyBoxProps): JSX.Element {
  const [reply, setReply] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useAutosizeTextarea(fieldRef, reply);
  const trimmed = reply.trim();
  const send = (): void => {
    if (trimmed && !actions.answering) actions.answer({ request, summary: trimmed });
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Row gap={2} align="end">
        <Textarea
          ref={fieldRef}
          rows={1}
          value={reply}
          maxLength={ANSWER_LIMIT}
          placeholder={`Reply to ${request.from.name}`}
          aria-label={`Reply to ${request.from.name} about ${request.title}`}
          className="text-on-surface min-h-0 flex-1 resize-none"
          onChange={(event) => {
            setReply(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              send();
            }
          }}
        />
        <Button type="submit" disabled={!trimmed || actions.answering}>
          Send
        </Button>
      </Row>
    </form>
  );
}

/** Props for {@link RequestRow}. */
interface RequestRowProps extends ReplyBoxProps {
  readonly orgLabel: string;
}

/** One request: the question, who asked and about what, what they are deciding, and the reply. */
function RequestRow({ request, orgLabel, actions }: RequestRowProps): JSX.Element {
  const { from, title, note, detail } = request;
  return (
    <EntityListRow
      interactive={false}
      leading={<ActorAvatar kind="human" name={from.name} size={20} />}
      title={note ?? `What should ${from.name} know about this?`}
      subtitle={
        <Stack gap={3}>
          <p>
            {from.name}, about {title}
          </p>
          {detail === '' ? null : <StaticMarkdown value={detail} />}
          <ReplyBox request={request} actions={actions} />
        </Stack>
      }
      wrap="all"
      meta={
        <RowMeta>
          <OrgChip orgId={request.organizationId} name={orgLabel} />
        </RowMeta>
      }
    />
  );
}

/** One row per request, each answered in place. */
export function ContextRequests({
  heading,
  requests,
  orgName,
  actions,
}: ContextRequestsProps): JSX.Element {
  return (
    <EntityList aria-label={heading} tone="tonal">
      {requests.map((request) => (
        <RequestRow
          key={request.requestId}
          request={request}
          orgLabel={orgName(request.organizationId)}
          actions={actions}
        />
      ))}
    </EntityList>
  );
}
