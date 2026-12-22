'use client';

/**
 * `today/review-rows` — work an agent finished and handed back for the signed-in person to check.
 *
 * @remarks
 * The row carries everything a person needs to judge the work: which Task, who did it, the whole
 * summary and the files and links on the Task. Both outcomes are in the row too. Marking it done
 * completes the Task, and sending it back returns the Task to the queue with what should change.
 */
import { ActorAvatar, EntityList, EntityListRow, RowMeta } from '@docket/ui/components';
import { Button, Stack } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';
import { StaticMarkdown } from '@/components/editor/static-markdown';
import { OrgChip } from '@/components/org-chip';

import { DecisionDetail } from './decision-detail';
import type { ReviewItem } from './needs-you-items';
import { NeedsYouMenu } from './needs-you-menu';
import { ReplyBox } from './reply-box';
import type { NeedsYouActions } from './use-needs-you-actions';

/** What every review row shares. */
interface RowContext {
  readonly orgName: (orgId: string) => string;
  /** The timezone defer times are read in. */
  readonly displayTimezone: string;
  readonly actions: NeedsYouActions;
}

/** Props for {@link ReviewRows}. */
export interface ReviewRowsProps extends RowContext {
  readonly reviews: readonly ReviewItem[];
}

/** Props for {@link ReviewRow}. */
interface ReviewRowProps extends RowContext {
  readonly review: ReviewItem;
}

/** One finished Task, with its two outcomes. */
function ReviewRow({ review, orgName, displayTimezone, actions }: ReviewRowProps): JSX.Element {
  const { agent, task, summary, organizationId } = review;
  return (
    <EntityListRow
      interactive={false}
      leading={<ActorAvatar kind="agent" name={agent.name} size={20} />}
      title={
        <Link href={`/orgs/${organizationId}/tasks/${task.id}`} className="hover:underline">
          {task.title}
        </Link>
      }
      wrap="all"
      subtitle={
        <Stack gap={3}>
          <p>{agent.name}</p>
          {summary ? <StaticMarkdown value={summary} /> : null}
          <DecisionDetail items={[review]} />
          <ReplyBox
            placeholder="What should change?"
            label={`What should change in ${task.title}?`}
            sendLabel="Send back"
            busy={actions.reviewing}
            onSend={(changes) => {
              actions.sendBack({ review, changes });
            }}
            primaryAction={
              <Button
                disabled={actions.reviewing}
                aria-label={`Mark ${task.title} done`}
                onClick={() => {
                  actions.accept(review);
                }}
              >
                Mark done
              </Button>
            }
          />
        </Stack>
      }
      meta={
        <RowMeta>
          <OrgChip orgId={organizationId} name={orgName(organizationId)} />
        </RowMeta>
      }
      trailing={
        <NeedsYouMenu
          target={{ taskId: task.id, items: [review] }}
          title={task.title}
          organizationId={organizationId}
          displayTimezone={displayTimezone}
          actions={actions}
        />
      }
    />
  );
}

/** One row per finished Task. */
export function ReviewRows({ reviews, ...row }: ReviewRowsProps): JSX.Element {
  return (
    <EntityList aria-label="Review" tone="tonal">
      {reviews.map((review) => (
        <ReviewRow key={review.claimId} review={review} {...row} />
      ))}
    </EntityList>
  );
}
