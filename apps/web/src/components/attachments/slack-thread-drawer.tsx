'use client';

/**
 * Right-side drawer for inspecting a linked `slack_thread` attachment on demand.
 *
 * @remarks
 * Uses `@docket/ui/primitives` (`Sheet`, `Button`, `Textarea`, `FieldError`, `Skeleton`,
 * `Separator`), {@link QueryLoadFailure}, and typed TanStack Query helpers from `@/lib/query`
 * (`apiQueryOptions`, `useApiQuery`, `useApiMutation`). All failure text is application-owned copy.
 */
import { ArrowUp, MessageSquare, OpenInNew, X } from '@docket/ui/icons';
import {
  Badge,
  Button,
  FieldError,
  Separator,
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Textarea,
} from '@docket/ui/primitives';
import { useState, type JSX, type SyntheticEvent } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { readProblemError, userErrorMessage } from '@/lib/problem';
import { apiQueryOptions, STALE, useApiMutation, useApiQuery } from '@/lib/query';

/** One normalized Slack thread reply returned by the API. */
export interface SlackThreadMessageItem {
  readonly ts: string;
  readonly threadTs: string | null;
  readonly authorId: string | null;
  readonly authorName: string;
  readonly isBot: boolean;
  readonly text: string;
  readonly wrappedText: string;
  readonly sentAt: string | null;
}

/** Response payload for reading a linked Slack thread. */
export interface SlackThreadDetail {
  readonly attachmentId: string;
  readonly title: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly teamId: string;
  readonly threadTs: string;
  readonly permalink: string | null;
  readonly authorDisplayName: string | null;
  readonly replyCount: number;
  readonly snippet: string;
  readonly isSlackConnect: boolean;
  readonly canReply: boolean;
  readonly replyBlockedReason: string | null;
  readonly messages: readonly SlackThreadMessageItem[];
  readonly hasMore: boolean;
}

/** Response payload for posting a reply to a linked Slack thread. */
export interface SlackThreadReplyResponse {
  readonly ok: true;
  readonly attachmentId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
}

/** Response payload for non-destructively unlinking a Slack thread attachment. */
export interface SlackThreadUnlinkResponse {
  readonly id: string;
  readonly unlinked: true;
  readonly archivedAt: string;
}

/** Props for {@link SlackThreadDrawer}. */
export interface SlackThreadDrawerProps {
  readonly orgId: string;
  readonly attachmentId: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onUnlinked?: (attachmentId: string) => void;
}

const LOAD_ERROR_COPY = 'Could not load replies from Slack. Check your connection and try again.';
const REPLY_ERROR_COPY = 'Your reply could not be sent to Slack. Try again.';
const UNLINK_ERROR_COPY = 'Could not unlink this Slack thread. Try again.';

/** Hierarchical TanStack Query key for one `slack_thread` attachment's live replies. */
export function slackThreadQueryKey(
  orgId: string,
  attachmentId: string,
): readonly ['org', string, 'attachments', string, 'slack-thread'] {
  return ['org', orgId, 'attachments', attachmentId, 'slack-thread'];
}

function slackThreadEndpoint(orgId: string, attachmentId: string): string {
  return `/v1/orgs/${encodeURIComponent(orgId)}/attachments/${encodeURIComponent(attachmentId)}/slack-thread`;
}

/** Typed query definition for reading live Slack thread replies. */
export function slackThreadDef(orgId: string, attachmentId: string) {
  return apiQueryOptions<SlackThreadDetail>(
    slackThreadQueryKey(orgId, attachmentId),
    () =>
      fetch(slackThreadEndpoint(orgId, attachmentId), {
        method: 'GET',
        credentials: 'include',
      }),
    LOAD_ERROR_COPY,
    { staleTime: STALE.volatile },
  );
}

function formatMessageTime(sentAt: string | null, fallbackTs: string): string {
  const source = sentAt ?? fallbackTs;
  const numeric = Number(source);
  const date =
    Number.isFinite(numeric) && numeric > 0 ? new Date(numeric * 1000) : new Date(source);
  if (Number.isNaN(date.getTime())) return fallbackTs;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ThreadSkeleton(): JSX.Element {
  return (
    <div className="space-y-4 py-2" aria-label="Loading Slack thread">
      <div className="space-y-2">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-12 w-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-10 w-5/6" />
      </div>
    </div>
  );
}

interface MessageListProps {
  readonly messages: readonly SlackThreadMessageItem[];
}

function ThreadMessageList({ messages }: MessageListProps): JSX.Element {
  if (messages.length === 0) {
    return (
      <p className="text-body-small text-on-surface-variant py-6 text-center">
        No messages were returned for this thread.
      </p>
    );
  }
  return (
    <ul className="space-y-3" aria-label="Slack thread messages">
      {messages.map((msg) => (
        <li key={msg.ts} className="space-y-1 py-2">
          <div className="flex items-baseline gap-2">
            <span className="text-title-small text-on-surface">{msg.authorName}</span>
            {msg.isBot ? <Badge variant="secondary">App</Badge> : null}
            <span className="text-label-medium text-on-surface-variant ml-auto font-mono">
              {formatMessageTime(msg.sentAt, msg.ts)}
            </span>
          </div>
          <p className="text-body-small text-on-surface break-words whitespace-pre-wrap">
            {msg.text}
          </p>
        </li>
      ))}
    </ul>
  );
}

interface ReplyComposerProps {
  readonly draft: string;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly onDraftChange: (value: string) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function ReplyComposer({
  draft,
  busy,
  errorMessage,
  onDraftChange,
  onSubmit,
}: ReplyComposerProps): JSX.Element {
  return (
    <form onSubmit={onSubmit} className="w-full space-y-2">
      <label htmlFor="slack-thread-reply-input" className="text-label-medium text-on-surface block">
        Reply in Slack
      </label>
      <Textarea
        id="slack-thread-reply-input"
        value={draft}
        onChange={(event) => {
          onDraftChange(event.target.value);
        }}
        placeholder="Write a reply to this thread"
        rows={3}
        disabled={busy}
      />
      {errorMessage ? <FieldError>{errorMessage}</FieldError> : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={busy || draft.trim().length === 0}>
          <ArrowUp aria-hidden className="size-3.5" />
          Send reply
        </Button>
      </div>
    </form>
  );
}

interface ThreadHeaderProps {
  readonly thread: SlackThreadDetail | undefined;
  readonly unlinking: boolean;
  readonly unlinkError: string | null;
  readonly onUnlink: () => void;
}

function ThreadHeaderSection({
  thread,
  unlinking,
  unlinkError,
  onUnlink,
}: ThreadHeaderProps): JSX.Element {
  const channelLabel = thread ? `#${thread.channelName.replace(/^#/, '')}` : 'Slack thread';
  const replySummary = thread
    ? `Related discussion · ${thread.replyCount === 1 ? '1 reply' : `${String(thread.replyCount)} replies`}`
    : 'Live replies loaded on demand from Slack.';

  return (
    <>
      <SheetHeader>
        <div className="flex items-start justify-between gap-2 pt-3">
          <div className="min-w-0 space-y-1">
            <SheetTitle className="text-title-medium flex items-center gap-2">
              <MessageSquare aria-hidden className="text-on-surface-variant size-4 shrink-0" />
              <span className="truncate">{channelLabel}</span>
            </SheetTitle>
            <SheetDescription className="text-body-small text-on-surface-variant">
              {replySummary}
            </SheetDescription>
          </div>
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="Close Slack thread">
              <X aria-hidden className="size-4" />
            </Button>
          </SheetClose>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 pb-3">
          {thread?.permalink ? (
            <Button asChild variant="secondary" size="sm">
              <a href={thread.permalink} target="_blank" rel="noreferrer noopener">
                <OpenInNew aria-hidden className="size-3.5" />
                Open in Slack
              </a>
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" disabled={unlinking} onClick={onUnlink}>
            Unlink thread
          </Button>
        </div>
        {unlinkError ? <FieldError>{unlinkError}</FieldError> : null}
      </SheetHeader>
      <Separator />
    </>
  );
}

interface DrawerInnerProps {
  readonly orgId: string;
  readonly attachmentId: string;
  readonly onClose: () => void;
  readonly onUnlinked?: ((attachmentId: string) => void) | undefined;
}

function useThreadMutations(
  orgId: string,
  attachmentId: string,
  onClose: () => void,
  onUnlinked?: (attachmentId: string) => void,
) {
  const [draft, setDraft] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const threadKey = slackThreadQueryKey(orgId, attachmentId);

  const replyMutation = useApiMutation<SlackThreadReplyResponse, string>({
    mutationFn: async (text) => {
      const response = await fetch(`${slackThreadEndpoint(orgId, attachmentId)}/reply`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) throw await readProblemError(response, REPLY_ERROR_COPY);
      return (await response.json()) as SlackThreadReplyResponse;
    },
    invalidateKeys: [threadKey],
    failure: 'silent',
    onSuccess: () => {
      setDraft('');
      setReplyError(null);
    },
    onError: (err) => {
      setReplyError(userErrorMessage(err, REPLY_ERROR_COPY));
    },
  });

  const unlinkMutation = useApiMutation<SlackThreadUnlinkResponse, undefined>({
    mutationFn: async () => {
      const response = await fetch(slackThreadEndpoint(orgId, attachmentId), {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!response.ok) throw await readProblemError(response, UNLINK_ERROR_COPY);
      return (await response.json()) as SlackThreadUnlinkResponse;
    },
    invalidateKeys: [threadKey],
    failure: 'silent',
    onSuccess: () => {
      setUnlinkError(null);
      onUnlinked?.(attachmentId);
      onClose();
    },
    onError: (err) => {
      setUnlinkError(userErrorMessage(err, UNLINK_ERROR_COPY));
    },
  });

  return {
    draft,
    setDraft,
    replyError,
    setReplyError,
    unlinkError,
    setUnlinkError,
    replyMutation,
    unlinkMutation,
  };
}

function SlackThreadDrawerContent({
  orgId,
  attachmentId,
  onClose,
  onUnlinked,
}: DrawerInnerProps): JSX.Element {
  const threadQuery = useApiQuery(slackThreadDef(orgId, attachmentId));
  const state = useThreadMutations(orgId, attachmentId, onClose, onUnlinked);
  const thread = threadQuery.data;

  const handleReplySubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = state.draft.trim();
    if (!trimmed) return;
    state.setReplyError(null);
    state.replyMutation.mutate(trimmed);
  };

  return (
    <>
      <ThreadHeaderSection
        thread={thread}
        unlinking={state.unlinkMutation.isPending}
        unlinkError={state.unlinkError}
        onUnlink={() => {
          state.setUnlinkError(null);
          state.unlinkMutation.mutate(undefined);
        }}
      />
      <SheetBody>
        <div className="py-3">
          {threadQuery.isPending ? <ThreadSkeleton /> : null}
          {threadQuery.isError ? (
            <QueryLoadFailure title="Slack thread" query={threadQuery} size="panel" />
          ) : null}
          {thread ? <ThreadMessageList messages={thread.messages} /> : null}
        </div>
      </SheetBody>
      {thread ? (
        <>
          <Separator />
          <SheetFooter className="flex-col items-stretch">
            <div className="py-3">
              {thread.canReply ? (
                <ReplyComposer
                  draft={state.draft}
                  busy={state.replyMutation.isPending}
                  errorMessage={state.replyError}
                  onDraftChange={state.setDraft}
                  onSubmit={handleReplySubmit}
                />
              ) : thread.replyBlockedReason ? (
                <p className="text-body-small text-on-surface-variant">
                  {thread.replyBlockedReason}
                </p>
              ) : null}
            </div>
          </SheetFooter>
        </>
      ) : null}
    </>
  );
}

/** Right-side drawer presenting a `slack_thread` attachment's live replies and actions. */
export function SlackThreadDrawer({
  orgId,
  attachmentId,
  open,
  onOpenChange,
  onUnlinked,
}: SlackThreadDrawerProps): JSX.Element {
  return (
    <Sheet open={open && attachmentId !== null} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        size="wide"
        presentation="responsive-fullscreen"
        aria-label="Slack thread"
      >
        {attachmentId ? (
          <SlackThreadDrawerContent
            key={attachmentId}
            orgId={orgId}
            attachmentId={attachmentId}
            onClose={() => {
              onOpenChange(false);
            }}
            onUnlinked={onUnlinked}
          />
        ) : (
          <>
            <SheetTitle className="sr-only">Slack thread</SheetTitle>
            <SheetDescription className="sr-only">Linked Slack thread details.</SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
