'use client';

/**
 * `today/today-empty-state` — the calm, welcoming empty state for `/today`.
 */
import { ArrowRight, Calendar, ListChecks, Sparkles } from '@docket/ui/icons';
import { Badge, Button, Input, Surface, Text } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import { type JSX, type SubmitEvent, useState } from 'react';

import { presentFailure, presentRejectedResponse } from '@/components/feedback';
import { api } from '@/lib/api';
import { todayISODate } from '@/lib/today';

/** Props for {@link TodayEmptyState}. */
export interface TodayEmptyStateProps {
  /** Whether no daily plan has been started yet (vs. cleared all items). */
  readonly unplanned?: boolean;
  /** Optional first name for the greeting. */
  readonly firstName?: string | undefined;
  /** Active workspace id used for inline quick-add and integration link. */
  readonly orgId?: string | null | undefined;
  /** Local ISO date string (`YYYY-MM-DD`) for adding to today's plan. */
  readonly date?: string | undefined;
  /** Invoked when the user clicks "Plan today with Athena". */
  readonly onPlan?: (() => void) | undefined;
  /** Invoked after a task is added inline so the Today view refreshes. */
  readonly onTaskAdded?: (() => void) | undefined;
}

interface EmptyStarterCardsProps {
  readonly orgId: string | null;
  readonly onPlan?: (() => void) | undefined;
}

function EmptyStarterCards({ orgId, onPlan }: EmptyStarterCardsProps): JSX.Element {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {onPlan ? (
        <Surface tone="page" shape="medium" pad="comfortable" className="flex flex-col gap-2">
          <Button
            type="button"
            variant="secondary"
            controlSize="sm"
            className="justify-start gap-2"
            onClick={onPlan}
          >
            <Sparkles aria-hidden="true" />
            Plan today with Athena
          </Button>
          <Text as="p" token="body-medium" tone="muted">
            Draft focus tasks tailored to your workday hours.
          </Text>
        </Surface>
      ) : null}

      {orgId ? (
        <Surface tone="page" shape="medium" pad="comfortable" className="flex flex-col gap-2">
          <Button asChild variant="ghost" controlSize="sm" className="justify-start gap-2">
            <Link href={`/orgs/${orgId}/settings/connections/google-calendar`}>
              <Calendar aria-hidden="true" />
              Connect your calendar
            </Link>
          </Button>
          <Text as="p" token="body-medium" tone="muted">
            Pull meetings in so plans fit your free hours.
          </Text>
        </Surface>
      ) : null}

      <Surface tone="page" shape="medium" pad="comfortable" className="flex flex-col gap-2">
        <Button asChild variant="ghost" controlSize="sm" className="justify-start gap-2">
          <Link href="/tasks">
            <ListChecks aria-hidden="true" />
            Browse all tasks
            <ArrowRight aria-hidden="true" className="ml-auto" />
          </Link>
        </Button>
        <Text as="p" token="body-medium" tone="muted">
          Pick an existing task to bring onto today’s plan.
        </Text>
      </Surface>
    </div>
  );
}

async function postQuickAddTask(orgId: string, text: string, date: string): Promise<boolean> {
  const captureRes = await api.v1.orgs[':orgId'].capture.$post({
    param: { orgId },
    json: { text },
  });
  if (!captureRes.ok) {
    await presentRejectedResponse(captureRes, 'Could not add that task.');
    return false;
  }
  const created = (await captureRes.json()) as { id: string };
  const planRes = await api.v1['daily-plan'].$post({
    json: { refOrganizationId: orgId, refTaskId: created.id, date, sort: 0 },
  });
  if (!planRes.ok) {
    await presentRejectedResponse(
      planRes,
      'Saved your task, but could not place the task on today.',
    );
    return false;
  }
  return true;
}

/**
 * Empty state shown on `/today` when no tasks are currently on today's plan.
 */
export function TodayEmptyState({
  unplanned = false,
  firstName,
  orgId = null,
  date,
  onPlan,
  onTaskAdded,
}: TodayEmptyStateProps): JSX.Element {
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const greeting = firstName ? `Your day is wide open, ${firstName}.` : 'Your day is wide open.';
  const resolvedDate = date && date.length > 0 ? date : todayISODate();

  async function handleQuickAdd(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft.trim();
    if (!orgId || !text || submitting) return;
    setSubmitting(true);
    try {
      if (await postQuickAddTask(orgId, text, resolvedDate)) {
        setDraft('');
        onTaskAdded?.();
      }
    } catch (caught) {
      presentFailure(caught, 'Could not add that task right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Surface tone="card" shape="large" pad="roomy" className="space-y-5 p-6">
      <div className="space-y-2">
        <Badge variant="secondary">{unplanned ? 'Fresh slate' : 'All caught up'}</Badge>
        <Text as="h3" token="headline-small">
          {unplanned ? greeting : 'No tasks left on today’s plan'}
        </Text>
        <Text as="p" token="body-medium" tone="muted" className="max-w-lg">
          {unplanned
            ? 'Add one task to start your day, or let Athena sketch a realistic plan around your work hours.'
            : 'Take a breather, pull in another task, or ask Athena what makes sense next.'}
        </Text>
      </div>

      {orgId ? (
        <form
          onSubmit={(event) => {
            void handleQuickAdd(event);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <label htmlFor="today-empty-quick-add" className="sr-only">
            Add your first task for today
          </label>
          <Input
            id="today-empty-quick-add"
            type="text"
            value={draft}
            disabled={submitting}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            placeholder="Add your first task for today…"
            className="min-w-0 flex-1"
          />
          <Button type="submit" disabled={submitting || !draft.trim()}>
            {submitting ? 'Adding…' : 'Add task'}
          </Button>
        </form>
      ) : null}

      <EmptyStarterCards orgId={orgId} onPlan={onPlan} />
    </Surface>
  );
}
