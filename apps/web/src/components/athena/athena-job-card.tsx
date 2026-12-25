'use client';

/**
 * `athena-job-card` — one piece of delegated work, rendered as a flat work entry.
 *
 * @remarks
 * A list row with a body, not a card: an 8px state dot in a 24px gutter, a one-line title with its
 * time and an always-present overflow menu, one state line, then saved review content and its decision (waiting) or receipt
 * (finished), then the step disclosure. It renders the same in the rail, the wide conversation,
 * and a task page, and never grows past a 640px measure. See "What to build instead" §1 of
 * `docs/design/audits/2026-09-18-athena-companion.md`.
 *
 * The entry fetches its own detail lazily ({@link personalAthenaDetailDef}) and drives its own
 * actions ({@link useAthenaActions}), so any host can drop one in without threading session state
 * down. Its ids are scoped per render with `useId`, so two hosts showing the same job never share
 * an id; a host that needs to find the entry reads `data-athena-job` inside its own container.
 */
import type { ProposalGroupOut } from '@docket/athena/agent-contract';
import type { AthenaAssignmentOut } from '@docket/athena/athena-contract';
import { useQueryClient } from '@tanstack/react-query';
import { relativeTime } from '@docket/ui';
import { RelativeTime } from '@docket/ui/components';
import { cn } from '@docket/ui/lib/utils';
import { focusRing } from '@docket/ui/primitives';
import { type JSX, useEffect, useId, useState } from 'react';

import { ProposalGroupCard } from '@/components/agents/proposal-group-card';
import { useMentionOrgId } from '@/components/mentions/use-mention-org';
import {
  athenaQueueState,
  type AthenaQueueState,
  type PersonalAthenaSessionDetail,
  type PersonalAthenaSessionSummary,
  type PersonalAthenaStatus,
} from '@/lib/athena/presentation';
import { jobStatusLine, jobTone, type JobTone } from '@/lib/athena/job-presentation';
import { repeatLabel, repeatPaused } from '@/lib/athena/repeats';
import {
  personalAthenaDetailDef,
  personalAthenaProposalsDef,
  personalAthenaTransport,
  type PersonalAthenaTransport,
} from '@/lib/athena/query-defs';
import { queryKeys, useApiQuery } from '@/lib/query';

import { JobDevicePicker } from './job-device-picker';
import { JobCardBody, type JobMenuAction, JobOverflowMenu, JobReplyForm } from './job-card-parts';
import { pendingCommentReview, ReviewRequest } from './pending-comment-review';
import { type AssignmentRepeat, useAssignmentRepeat } from './use-assignment-repeat';
import { useAthenaActions } from './use-athena-actions';

/** Props for {@link AthenaJobCard}. */
export interface AthenaJobCardProps {
  /** The queue row this entry renders and keeps live. */
  readonly job: PersonalAthenaSessionSummary;
  readonly transport?: PersonalAthenaTransport;
  /** Override the `<article>` id, for a host that anchors a link to it. */
  readonly id?: string;
  /** Extra classes for the entry's root, e.g. a host's own vertical rhythm. */
  readonly className?: string;
}

/** Statuses a job never leaves: no more lifecycle actions, and no more Reply. */
const TERMINAL_STATUSES: ReadonlySet<PersonalAthenaStatus> = new Set([
  'completed',
  'failed',
  'canceled',
]);

/** The state dot's fill for each tone: solid primary while open, muted when done, error stopped. */
// placeholder: live activity indicator pulsing only while an active Athena job is currently executing
const DOT_CLASS_BY_TONE: Readonly<Record<JobTone, string>> = {
  attention: 'bg-primary',
  active: 'bg-primary animate-pulse motion-reduce:animate-none',
  done: 'bg-on-surface-variant/30',
  stopped: 'bg-error',
};

/**
 * The entry's root: a 24px gutter for the dot and a 640px measure. No vertical padding — the
 * host's 32px gap is the whole space between two entries.
 */
const ENTRY_CLASS = cn(
  'relative flex w-full max-w-160 flex-col gap-2 rounded-lg pl-6 outline-none',
  focusRing,
);

/** The overflow menu's permissions, derived from a job's current status. */
interface JobPermissions {
  readonly isFinished: boolean;
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canCancel: boolean;
}

/**
 * Derive what a job's overflow menu may offer from its current lifecycle status — the caller's
 * "current" is the live status, not necessarily the summary's, since the loaded detail can have
 * moved on (e.g. a decision that just carried the job from `awaiting_approval` to `running`).
 */
function jobPermissions(
  status: PersonalAthenaStatus,
  queueState: AthenaQueueState,
): JobPermissions {
  return {
    isFinished: TERMINAL_STATUSES.has(status),
    canPause: status === 'running',
    canResume: status === 'awaiting_input',
    canCancel: queueState !== 'finished',
  };
}

/** How a repeating entry says so on its state line; nothing for work that runs once. */
function repeatNote(assignment: AthenaAssignmentOut | undefined): readonly string[] {
  if (!assignment) return [];
  return [repeatPaused(assignment) ? 'Repeat paused' : repeatLabel(assignment)];
}

/** Props for {@link JobTitleLine}. */
interface JobTitleLineProps {
  readonly titleId: string;
  readonly objective: string;
  readonly createdAt: string;
  readonly permissions: JobPermissions;
  readonly onAction: (action: JobMenuAction) => void;
  readonly repeat: AssignmentRepeat | undefined;
}

/** Line 1: the objective, when it started, and the overflow menu that never moves. */
function JobTitleLine({
  titleId,
  objective,
  createdAt,
  permissions,
  onAction,
  repeat,
}: JobTitleLineProps): JSX.Element {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <h3 id={titleId} className="text-on-surface text-title-small min-w-0 flex-1 truncate">
        {objective}
      </h3>
      <RelativeTime iso={createdAt} className="text-on-surface-variant text-label-medium shrink-0">
        {relativeTime(createdAt)}
      </RelativeTime>
      <JobOverflowMenu
        canPause={permissions.canPause}
        canResume={permissions.canResume}
        canCancel={permissions.canCancel}
        canReply={!permissions.isFinished}
        onAction={onAction}
        repeat={repeat}
      />
    </div>
  );
}

/** A job's loaded detail, its actions, and the state both derive. */
interface JobEntryState {
  readonly detail: PersonalAthenaSessionDetail | undefined;
  readonly actions: ReturnType<typeof useAthenaActions>;
  readonly tone: JobTone;
  readonly permissions: JobPermissions;
}

/**
 * Load one job's detail, poll it while it runs, and wire its actions.
 *
 * @remarks
 * The detail can outpace the summary the host handed us — e.g. right after a decision carries the
 * job from `awaiting_approval` to `running` — so the dot, the menu, and the poll cadence all follow
 * the loaded detail's status once it exists.
 */
const SESSION_STREAM_EVENTS = ['thought', 'action', 'response', 'elicitation', 'error'] as const;

function usePersonalSessionStream(sessionId: string, status: PersonalAthenaStatus): void {
  const queryClient = useQueryClient();
  const active = !TERMINAL_STATUSES.has(status);
  useEffect(() => {
    if (!active || typeof EventSource === 'undefined') return;
    const source = new EventSource(
      `/v1/me/athena/sessions/${encodeURIComponent(sessionId)}/stream`,
    );
    const refresh = (): void => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.athenaSession(sessionId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.athenaSessionProposals(sessionId) });
    };
    for (const eventName of SESSION_STREAM_EVENTS) {
      source.addEventListener(eventName, refresh);
    }
    source.onerror = () => {
      source.close();
      refresh();
    };
    return () => {
      source.close();
    };
  }, [active, queryClient, sessionId]);
}

function useJobEntry(
  job: PersonalAthenaSessionSummary,
  transport: PersonalAthenaTransport,
): JobEntryState {
  const queryClient = useQueryClient();
  const detail = useApiQuery({
    ...personalAthenaDetailDef(job.id, transport, true),
    refetchInterval: (query) =>
      jobTone(query.state.data?.status ?? job.status) === 'active' ? 3_000 : false,
  });
  const liveStatus: PersonalAthenaStatus = detail.data?.status ?? job.status;
  usePersonalSessionStream(job.id, liveStatus);
  const actions = useAthenaActions({
    selectedId: job.id,
    transport,
    onSelected: (next) => {
      queryClient.setQueryData(queryKeys.athenaSession(next.id), next);
    },
  });
  const liveQueueState: AthenaQueueState =
    detail.data?.queueState ?? job.queueState ?? athenaQueueState(liveStatus);
  return {
    detail: detail.data,
    actions,
    tone: jobTone(liveStatus),
    permissions: jobPermissions(liveStatus, liveQueueState),
  };
}

interface JobProposalGroupsProps {
  readonly groups: readonly ProposalGroupOut[];
  readonly pending: boolean;
  readonly onDecideGroup: (
    groupId: string,
    decision: 'approve' | 'reject',
    activityIds?: readonly string[],
  ) => void;
  readonly onEditProposal: (activityId: string, input: Record<string, unknown>) => void;
}

interface JobCardSectionsProps {
  readonly job: PersonalAthenaSessionSummary;
  readonly detail: PersonalAthenaSessionDetail | undefined;
  readonly actions: ReturnType<typeof useAthenaActions>;
  readonly tone: JobTone;
  readonly permissions: JobPermissions;
  readonly mentionOrgId: string | undefined;
  readonly replyOpen: boolean;
  readonly transport: PersonalAthenaTransport;
  readonly onCloseReply: () => void;
}

/** The proposed changes an entry reviews as groups. */
interface JobProposals {
  readonly groups: readonly ProposalGroupOut[];
  /** The first read is still out, so whether a group will carry the decision is unknown. */
  readonly loading: boolean;
}

/**
 * Read a waiting entry's proposed changes, minus one the entry already shows in full with its own
 * Approve and Reject.
 */
function useJobProposals(
  sessionId: string,
  transport: PersonalAthenaTransport,
  detail: PersonalAthenaSessionDetail | undefined,
  tone: JobTone,
): JobProposals {
  const enabled =
    detail !== undefined && tone === 'attention' && transport.decideProposalGroup !== undefined;
  const { data, isLoading } = useApiQuery({
    ...personalAthenaProposalsDef(sessionId, transport),
    enabled,
  });
  if (!enabled) return { groups: [], loading: false };
  const reviewedId = pendingCommentReview(detail)?.activityId;
  return {
    groups: (data ?? []).filter(
      (group) => !group.items.every((item) => item.activityId === reviewedId),
    ),
    loading: isLoading,
  };
}

function JobProposalGroups({
  groups,
  pending,
  onDecideGroup,
  onEditProposal,
}: JobProposalGroupsProps): JSX.Element | null {
  if (groups.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <ProposalGroupCard
          key={group.proposalGroupId}
          group={group}
          canAct
          pending={pending}
          onDecide={onDecideGroup}
          onEdit={onEditProposal}
        />
      ))}
    </div>
  );
}

function JobCardSections({
  job,
  detail,
  actions,
  tone,
  permissions,
  mentionOrgId,
  replyOpen,
  transport,
  onCloseReply,
}: JobCardSectionsProps): JSX.Element {
  const proposals = useJobProposals(job.id, transport, detail, tone);
  return (
    <>
      {detail?.deviceFailure?.canResend ? (
        <JobDevicePicker sessionId={job.id} waiting={detail.deviceFailure.waiting} />
      ) : null}
      {replyOpen && !permissions.isFinished ? (
        <JobReplyForm
          pending={actions.pending}
          mentionOrgId={mentionOrgId}
          onSend={(body) => {
            actions.sendMessage(body);
            onCloseReply();
          }}
        />
      ) : null}
      <JobProposalGroups
        groups={proposals.groups}
        pending={actions.pending}
        onDecideGroup={(groupId, decision, activityIds) => {
          actions.decideGroup({ groupId, decision, activityIds });
        }}
        onEditProposal={(activityId, input) => {
          actions.editProposal({ activityId, input });
        }}
      />
      <JobCardBody
        detail={detail}
        approvedInGroups={proposals.loading || proposals.groups.length > 0}
        isFinished={permissions.isFinished}
        showReceipt={tone === 'done'}
        mentionOrgId={mentionOrgId}
        pending={actions.pending}
        undoPending={actions.undoPending}
        onChoose={(decision, optionId) => {
          actions.decide({ id: decision.id, option: optionId, kind: decision.kind });
        }}
        onAnswer={(decision, body) => {
          actions.decide({ id: decision.id, option: body, kind: decision.kind });
        }}
        onUndo={(changeSetId, onReverted) => {
          actions.undo(changeSetId, { onSuccess: onReverted });
        }}
      />
    </>
  );
}

/**
 * One piece of delegated work as a flat entry: title line, state line, decision or receipt, and
 * steps — with no badge, no box, and no permanent Reply.
 */
export function AthenaJobCard({
  job,
  transport = personalAthenaTransport,
  id,
  className,
}: AthenaJobCardProps): JSX.Element {
  const { detail, actions, tone, permissions } = useJobEntry(job, transport);
  const mentionOrgId = useMentionOrgId(job.workspace?.id);
  const [replyOpen, setReplyOpen] = useState(false);
  const repeat = useAssignmentRepeat(job.assignmentId);

  const scope = useId();
  const articleId = id ?? `athena-job-${scope}`;
  const titleId = `${articleId}-title`;

  function handleAction(action: JobMenuAction): void {
    if (action === 'reply') {
      setReplyOpen(true);
      return;
    }
    actions.lifecycle(action);
  }

  return (
    <article
      id={articleId}
      aria-labelledby={titleId}
      data-athena-job={job.id}
      data-state={tone}
      // Focusable by script only, so a one-line mention elsewhere on the page can hand focus here.
      tabIndex={-1}
      className={cn(ENTRY_CLASS, className)}
    >
      <span
        aria-hidden="true"
        data-slot="athena-job-dot"
        className={cn('absolute top-3 left-2 size-2 rounded-full', DOT_CLASS_BY_TONE[tone])}
      />
      <JobTitleLine
        titleId={titleId}
        objective={pendingCommentReview(detail) ? 'Review comment' : job.objective}
        createdAt={job.createdAt}
        permissions={permissions}
        onAction={handleAction}
        repeat={job.assignmentId ? repeat : undefined}
      />
      <p data-slot="athena-job-state" className="text-on-surface-variant text-body-medium -mt-1">
        {[jobStatusLine(detail ?? null, job), ...repeatNote(repeat.assignment)].join(' · ')}
      </p>
      <JobCardSections
        job={job}
        detail={detail}
        actions={actions}
        tone={tone}
        permissions={permissions}
        mentionOrgId={mentionOrgId}
        replyOpen={replyOpen}
        transport={transport}
        onCloseReply={() => {
          setReplyOpen(false);
        }}
      />
      {pendingCommentReview(detail) ? <ReviewRequest objective={job.objective} /> : null}
    </article>
  );
}
