'use client';

import { Button, Field, Input } from '@docket/ui/primitives';
import { useState, type JSX, type SyntheticEvent } from 'react';

import { api } from '@/lib/api';
import { unwrap, useApiMutation } from '@/lib/query';

/** Props for {@link StreamEventLinkControl}. */
export interface StreamEventLinkControlProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Event identifier being linked. */
  readonly eventId: string;
}

/** Associate an unresolved activity event with an existing Docket task. */
export function StreamEventLinkControl({
  orgId,
  eventId,
}: StreamEventLinkControlProps): JSX.Element {
  const [taskId, setTaskId] = useState('');
  const [linked, setLinked] = useState(false);

  const linkMutation = useApiMutation({
    mutationFn: (targetTaskId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].stream[':eventId'].link.$post({
            param: { orgId, eventId },
            json: { taskId: targetTaskId },
          }),
        'Could not link this activity to a task.',
      ),
    invalidateKeys: [['org', orgId, 'stream']],
    failureTitle: 'Could not link this activity to a task.',
    onSuccess: () => {
      setLinked(true);
      setTaskId('');
    },
  });

  function handleSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = taskId.trim();
    if (!trimmed) return;
    linkMutation.mutate(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2 pt-1">
      <Field label="Link to task">
        <Input
          value={taskId}
          placeholder="Task ID"
          onChange={(e) => {
            setTaskId(e.target.value);
          }}
        />
      </Field>
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        disabled={!taskId.trim() || linkMutation.isPending}
      >
        {linkMutation.isPending ? 'Linking…' : linked ? 'Linked' : 'Link task'}
      </Button>
    </form>
  );
}
