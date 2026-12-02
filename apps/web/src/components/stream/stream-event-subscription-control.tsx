'use client';

/**
 * `stream` — follow/mute subscription control for an event's canonical entity target.
 */
import type { CanonicalEntityKind, SourceSystemKind } from '@docket/connections/event-contract';
import { Bell, BellOff } from '@docket/ui/icons';
import { Badge, Button, ControlGroup } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { api } from '@/lib/api';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

/** Props for {@link StreamEventSubscriptionControl}. */
export interface StreamEventSubscriptionControlProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Canonical kind of the event's subject entity, if present. */
  readonly entityKind: CanonicalEntityKind | null;
  /** Source system owning the entity. */
  readonly source: SourceSystemKind;
  /** External or canonical target identifier, if present. */
  readonly externalId: string | null;
}

/** Toggle explicit follow or mute status for an event's canonical entity target. */
export function StreamEventSubscriptionControl({
  orgId,
  entityKind,
  source,
  externalId,
}: StreamEventSubscriptionControlProps): JSX.Element | null {
  const targetReady = entityKind !== null && externalId !== null;
  const subscriptionsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.streamSubscriptions(orgId),
      () => api.v1.orgs[':orgId'].stream.subscriptions.$get({ param: { orgId } }),
      'Could not load stream subscriptions.',
      { staleTime: STALE.standard, enabled: targetReady },
    ),
  );

  const subscribeMutation = useApiMutation({
    mutationFn: (muted: boolean) => {
      if (entityKind === null || externalId === null) {
        return Promise.reject(new Error('Missing subscription target'));
      }
      return unwrap(
        () =>
          api.v1.orgs[':orgId'].stream.subscriptions.$post({
            param: { orgId },
            json: { entityKind, source, externalId, muted },
          }),
        'Could not update stream subscription.',
      );
    },
    invalidateKeys: [queryKeys.streamSubscriptions(orgId), ['org', orgId, 'stream']],
    failureTitle: 'Could not update stream subscription.',
  });

  if (!targetReady) return null;

  const existing = subscriptionsQ.data?.items.find(
    (item) =>
      item.entityKind === entityKind && item.source === source && item.externalId === externalId,
  );
  const isMuted = existing?.muted === true;
  const isFollowing = existing !== undefined && !existing.muted;

  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {isFollowing ? <Badge variant="secondary">Following</Badge> : null}
      {isMuted ? <Badge variant="outline">Muted</Badge> : null}
      <ControlGroup controlSize="sm">
        {!isFollowing ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={subscribeMutation.isPending}
            onClick={() => {
              subscribeMutation.mutate(false);
            }}
          >
            <Bell className="size-3.5" aria-hidden="true" />
            {isMuted ? 'Unmute & follow' : 'Follow'}
          </Button>
        ) : null}
        {!isMuted ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={subscribeMutation.isPending}
            onClick={() => {
              subscribeMutation.mutate(true);
            }}
          >
            <BellOff className="size-3.5" aria-hidden="true" />
            Mute
          </Button>
        ) : null}
      </ControlGroup>
    </div>
  );
}
