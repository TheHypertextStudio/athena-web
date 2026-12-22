'use client';

/**
 * `today/reply-requests` — questions the signed-in person answers in writing: a teammate asking for
 * context, or an agent that had to stop.
 *
 * @remarks
 * Both are a message to this person, so both read and are answered like one: who asked, their
 * question as the row's title, what it is about, and a reply box right under it. The reply is
 * written in the row so the question and everything it refers to stay in view. An agent's question
 * is about this person's own work, so it can also be deferred or passed on for context.
 */
import { ActorAvatar, EntityList, EntityListRow, RowMeta } from '@docket/ui/components';
import { Button, Row, Stack, Textarea } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useRef, useState } from 'react';

import Link from '@/components/docket-link';
import { StaticMarkdown } from '@/components/editor/static-markdown';
import { useAutosizeTextarea } from '@/components/editor/use-autosize-textarea';
import { OrgChip } from '@/components/org-chip';

import { DecisionDetail } from './decision-detail';
import type { BlockedItem, ContextRequestItem, ReplyItem } from './needs-you-items';
import { NeedsYouMenu } from './needs-you-menu';
import type { NeedsYouActions } from './use-needs-you-actions';

const ANSWER_LIMIT = 10_000;

/** What every row here shares. */
interface RowContext {
  readonly orgName: (orgId: string) => string;
  /** The timezone defer times are read in. */
  readonly displayTimezone: string;
  readonly actions: NeedsYouActions;
}

/** Props for {@link ReplyRequests}. */
export interface ReplyRequestsProps extends RowContext {
  readonly heading: string;
  readonly requests: readonly ReplyItem[];
}

/** Props for {@link ReplyBox}. */
interface ReplyBoxProps {
  readonly request: ReplyItem;
  /** Who asked. */
  readonly to: string;
  /** What the question is about. */
  readonly about: string;
  readonly actions: NeedsYouActions;
}

/** Write back to whoever asked. A reply that fails to send stays in the box. */
function ReplyBox({ request, to, about, actions }: ReplyBoxProps): JSX.Element {
  const [reply, setReply] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useAutosizeTextarea(fieldRef, reply);
  const trimmed = reply.trim();
  const send = (): void => {
    if (trimmed && !actions.answering) actions.answer({ request, text: trimmed });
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
          placeholder={`Reply to ${to}`}
          aria-label={`Reply to ${to} about ${about}`}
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

/** Props for {@link QuestionRow}. */
interface QuestionRowProps {
  readonly avatar: ReactNode;
  readonly question: string;
  readonly organizationId: string;
  readonly orgLabel: string;
  readonly children: ReactNode;
  readonly menu?: ReactNode;
}

/** The question as a row title, with everything about it underneath. */
function QuestionRow({
  avatar,
  question,
  organizationId,
  orgLabel,
  children,
  menu,
}: QuestionRowProps): JSX.Element {
  return (
    <EntityListRow
      interactive={false}
      leading={avatar}
      title={question}
      subtitle={<Stack gap={3}>{children}</Stack>}
      wrap="all"
      meta={
        <RowMeta>
          <OrgChip orgId={organizationId} name={orgLabel} />
        </RowMeta>
      }
      {...(menu ? { trailing: menu } : {})}
    />
  );
}

/** Props for {@link TeammateRow}. */
interface TeammateRowProps extends RowContext {
  readonly request: ContextRequestItem;
}

/** A teammate's request: the question, who asked and about what, and what they are deciding. */
function TeammateRow({ request, orgName, actions }: TeammateRowProps): JSX.Element {
  const { from, title, note, detail, organizationId } = request;
  return (
    <QuestionRow
      avatar={<ActorAvatar kind="human" name={from.name} size={20} />}
      question={note ?? `What should ${from.name} know about this?`}
      organizationId={organizationId}
      orgLabel={orgName(organizationId)}
    >
      <p>
        {from.name}, about {title}
      </p>
      {detail === '' ? null : <StaticMarkdown value={detail} />}
      <ReplyBox request={request} to={from.name} about={title} actions={actions} />
    </QuestionRow>
  );
}

/** Props for {@link AgentRow}. */
interface AgentRowProps extends RowContext {
  readonly request: BlockedItem;
}

/** A stopped agent's question: what it asks, on which Task, and what it did before it stopped. */
function AgentRow({ request, orgName, displayTimezone, actions }: AgentRowProps): JSX.Element {
  const { agent, task, reason, summary, organizationId } = request;
  return (
    <QuestionRow
      avatar={<ActorAvatar kind="agent" name={agent.name} size={20} />}
      question={reason}
      organizationId={organizationId}
      orgLabel={orgName(organizationId)}
      menu={
        <NeedsYouMenu
          target={{ taskId: task.id, items: [request] }}
          title={task.title}
          organizationId={organizationId}
          displayTimezone={displayTimezone}
          actions={actions}
        />
      }
    >
      <p>
        {agent.name}, about{' '}
        <Link
          href={`/orgs/${organizationId}/tasks/${task.id}`}
          className="text-on-surface underline underline-offset-2"
        >
          {task.title}
        </Link>
      </p>
      {summary ? <StaticMarkdown value={summary} /> : null}
      <DecisionDetail items={[request]} />
      <ReplyBox request={request} to={agent.name} about={task.title} actions={actions} />
    </QuestionRow>
  );
}

/** One row per question, each answered in place. */
export function ReplyRequests({ heading, requests, ...row }: ReplyRequestsProps): JSX.Element {
  return (
    <EntityList aria-label={heading} tone="tonal">
      {requests.map((request) =>
        request.kind === 'blocked' ? (
          <AgentRow key={request.claimId} request={request} {...row} />
        ) : (
          <TeammateRow key={request.requestId} request={request} {...row} />
        ),
      )}
    </EntityList>
  );
}
