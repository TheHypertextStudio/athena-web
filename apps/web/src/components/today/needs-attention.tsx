'use client';

/**
 * `today/needs-attention` — work that needs a decision today and is not on the plan.
 *
 * @remarks
 * Five groups, each answering a different question, none of them repeating the plan below:
 *
 * - **Review** — an agent finished work and handed it back. Each row shows the whole of what it says
 *   it did, and is marked done or sent back in place (`review-rows.tsx`). These come out of the
 *   approvals list (see `agent-reviews.ts`), so "Approvals" only means an agent holding for a
 *   signature.
 * - **Approvals** — an agent paused and is holding for a signature. The DTO calls this "the most
 *   urgent pane" (`apps/api/src/contracts/hub.ts`), and the product doctrine backs it: an agent never
 *   quietly changes things on someone's behalf. A signature outranks anything self-scheduled, so
 *   it sits first.
 * - **Asked of you** — a teammate has a decision to make and asked this person for context, or an
 *   agent stopped on a question only a person can answer. Both are answered in the row.
 * - **Blocked** — a dependency is incomplete, so the task cannot move no matter what else happens.
 * - **Due today** — a deadline lands today on a task that was never accepted into the plan. This is
 *   the one thing on the page a person could otherwise miss entirely.
 *
 * **This section replaced a count.** `GET /v1/hub/today` returns all three arrays, and the page
 * used to render a sentence summing their lengths with the unread mailbox —
 * `approvals + blocked + dueToday + inbox` — so a hundred unread notifications read as a hundred
 * things due today. Splitting the number into named parts was the first fix; showing the rows
 * instead of any number at all is the real one, because a count above a list the reader can
 * already see restates it.
 *
 * Anything already on the plan is filtered out by the caller. A task appearing twice on one screen
 * makes the day look busier than it is, and the plan row carries its own Blocked marker.
 *
 * Review and approval rows carry a menu that defers them or asks someone for context first
 * (`needs-you-menu.tsx`). Under its title each row says in full what is being decided, and any
 * context that came back (`decision-detail.tsx`).
 *
 * A group with nothing in it renders nothing, and the section itself disappears when they are all
 * empty. A clear day should be short, not a wall of zeroes.
 */
import type { HubTaskItem } from '../../lib/contracts/hub';
import { EntityList } from '@docket/ui/components';
import { Stack } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useMemo } from 'react';

import { DeferReasonModal } from '@/components/daily-planning/defer-reason-dialog';

import { DecisionDetail } from './decision-detail';
import HubTaskRow from './hub-task-row';
import {
  type DecidableItem,
  decidableByTask,
  isReplyItem,
  isReviewItem,
  type NeedsYouItem,
} from './needs-you-items';
import { NeedsYouMenu } from './needs-you-menu';
import { ReplyRequests } from './reply-requests';
import { ReviewRows } from './review-rows';
import { TodaySection } from './today-section';
import { type NeedsYouActions, useNeedsYouActions } from './use-needs-you-actions';

/** Props for {@link NeedsAttention}. */
export interface NeedsAttentionProps {
  /** Tasks behind agent sessions awaiting this person's approval. */
  readonly approvals: readonly HubTaskItem[];
  /** Tasks blocked by an incomplete dependency. */
  readonly blocked: readonly HubTaskItem[];
  /** Tasks due today that were never accepted into the plan. */
  readonly dueToday: readonly HubTaskItem[];
  /** Resolve a workspace's display name for the row chip. */
  readonly orgName: (orgId: string) => string;
  /** The Needs you queue: finished work, what each approval row stands for, and requests. */
  readonly waiting?: readonly NeedsYouItem[];
  /** The local day the page shows, as `YYYY-MM-DD`. */
  readonly date: string;
  /** The timezone defer times are read in. */
  readonly displayTimezone: string;
}

/** Props for {@link Group}. */
interface GroupProps {
  readonly heading: string;
  readonly count: number;
  /** Whether this group needs its own count: only when a sibling group also renders. */
  readonly showCount: boolean;
  readonly children: ReactNode;
}

/** One titled group, or nothing at all. */
function Group({ heading, count, showCount, children }: GroupProps): JSX.Element | null {
  if (count === 0) return null;
  return (
    <Stack gap={1}>
      <h3 className="text-on-surface-variant text-label-large">
        {heading}
        {showCount ? <span className="ml-1.5 tabular-nums">{count}</span> : null}
      </h3>
      {children}
    </Stack>
  );
}

/** Props for {@link TaskRows}. */
interface TaskRowsProps {
  readonly heading: string;
  readonly tasks: readonly HubTaskItem[];
  readonly orgName: (orgId: string) => string;
}

/** Rows that only point at their Task. */
function TaskRows({ heading, tasks, orgName }: TaskRowsProps): JSX.Element {
  return (
    <EntityList aria-label={heading} tone="tonal">
      {tasks.map((task) => (
        <HubTaskRow key={task.id} task={task} orgLabel={orgName(task.organizationId)} />
      ))}
    </EntityList>
  );
}

/** Props for {@link DecisionRows}. */
interface DecisionRowsProps extends TaskRowsProps {
  readonly waitingByTask: ReadonlyMap<string, readonly DecidableItem[]>;
  readonly displayTimezone: string;
  readonly actions: NeedsYouActions;
}

/** Rows a person decides, each with what it asks, any context that came back, and its menu. */
function DecisionRows({
  heading,
  tasks,
  orgName,
  waitingByTask,
  displayTimezone,
  actions,
}: DecisionRowsProps): JSX.Element {
  return (
    <EntityList aria-label={heading} tone="tonal">
      {tasks.map((task) => {
        const items = waitingByTask.get(task.id);
        return (
          <HubTaskRow
            key={task.id}
            task={task}
            orgLabel={orgName(task.organizationId)}
            detail={items ? <DecisionDetail items={items} /> : null}
            actions={
              items ? (
                <NeedsYouMenu
                  target={{ taskId: task.id, items }}
                  title={task.title}
                  organizationId={task.organizationId}
                  displayTimezone={displayTimezone}
                  actions={actions}
                />
              ) : null
            }
          />
        );
      })}
    </EntityList>
  );
}

const NO_ITEMS: readonly NeedsYouItem[] = [];

/** Work that needs a decision, an answer, or a look today, none of which the plan covers. */
export default function NeedsAttention({
  approvals,
  blocked,
  dueToday,
  orgName,
  waiting = NO_ITEMS,
  date,
  displayTimezone,
}: NeedsAttentionProps): JSX.Element | null {
  const actions = useNeedsYouActions({ date, displayTimezone });
  const waitingByTask = useMemo(() => decidableByTask(waiting), [waiting]);
  const reviews = useMemo(() => waiting.filter(isReviewItem), [waiting]);
  const requests = useMemo(() => waiting.filter(isReplyItem), [waiting]);
  const counts = [reviews, approvals, requests, blocked, dueToday].map((group) => group.length);
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  // With a single group showing, its count and the section's are the same number printed twice.
  const showCount = counts.filter((count) => count > 0).length > 1;
  const decisions = { orgName, waitingByTask, displayTimezone, actions };
  return (
    <TodaySection id="needs-attention-heading" heading="Needs attention" count={total}>
      <Stack gap={4}>
        <Group heading="Review" count={reviews.length} showCount={showCount}>
          <ReviewRows
            reviews={reviews}
            orgName={orgName}
            displayTimezone={displayTimezone}
            actions={actions}
          />
        </Group>
        <Group heading="Approvals" count={approvals.length} showCount={showCount}>
          <DecisionRows heading="Approvals" tasks={approvals} {...decisions} />
        </Group>
        <Group heading="Asked of you" count={requests.length} showCount={showCount}>
          <ReplyRequests
            heading="Asked of you"
            requests={requests}
            orgName={orgName}
            displayTimezone={displayTimezone}
            actions={actions}
          />
        </Group>
        <Group heading="Blocked" count={blocked.length} showCount={showCount}>
          <TaskRows heading="Blocked" tasks={blocked} orgName={orgName} />
        </Group>
        <Group heading="Due today" count={dueToday.length} showCount={showCount}>
          <TaskRows heading="Due today" tasks={dueToday} orgName={orgName} />
        </Group>
      </Stack>
      {actions.reasonFor === null ? null : (
        <DeferReasonModal
          key={`${actions.reasonFor.target.taskId}:${actions.reasonFor.until}`}
          heading={`Why snooze “${actions.reasonFor.title}” again?`}
          commentLabel="Private note"
          submitLabel="Snooze"
          submitting={actions.deferring}
          onSubmit={(reason) => {
            const pending = actions.reasonFor;
            if (!pending) return;
            actions.defer({
              ...pending.target,
              until: pending.until,
              title: pending.title,
              reason,
            });
          }}
          onCancel={actions.cancelReason}
        />
      )}
    </TodaySection>
  );
}
