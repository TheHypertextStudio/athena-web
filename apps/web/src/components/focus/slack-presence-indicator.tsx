'use client';

/**
 * `focus` — compact Immersive Focus Slack presence badge.
 *
 * @remarks
 * Renders `Slack · Focusing until 15:30 · DND on` with a one-click `Pause sync` button while
 * outward Focus presence sync is active. Returns `null` when Slack is disconnected or Focus sync
 * is disabled, so Immersive Focus stays quiet when presence sync is unused.
 */
import { MessageSquare, Pause, Play } from '@docket/ui/icons';
import { Button, DecorativeIcon, Surface, Text } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';

import { useApiMutation, useLiveApiQuery } from '@/lib/query';

import {
  postSlackPresencePause,
  slackPresenceQuery,
  slackQueryKeys,
  type SlackPresenceSnapshot,
} from '@/components/settings/slack-settings-client';

/** Props for {@link SlackPresenceIndicator}. */
export interface SlackPresenceIndicatorProps {
  /** Poll interval for live presence updates (milliseconds). */
  readonly pollIntervalMs?: number;
}

function formatExpirationClock(epochSeconds: number | null): string | null {
  if (!epochSeconds || epochSeconds <= 0) return null;
  const date = new Date(epochSeconds * 1000);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function formatIndicatorSummary(snapshot: SlackPresenceSnapshot): string {
  if (snapshot.paused) {
    return 'Slack · Sync paused';
  }
  const trimmed = snapshot.statusText?.trim();
  const status = trimmed && trimmed.length > 0 ? trimmed : 'Focusing';
  const until = formatExpirationClock(snapshot.statusExpiration);
  const parts = [`Slack · ${status}${until ? ` until ${until}` : ''}`];
  if (snapshot.dndActive) parts.push('DND on');
  return parts.join(' · ');
}

/** Compact Immersive Focus indicator showing active Slack status/DND with one-click pause. */
export function SlackPresenceIndicator({
  pollIntervalMs = 30_000,
}: SlackPresenceIndicatorProps): JSX.Element | null {
  const qc = useQueryClient();
  const presenceQ = useLiveApiQuery(slackPresenceQuery(), pollIntervalMs);

  const togglePause = useApiMutation({
    mutationFn: (paused: boolean) => postSlackPresencePause(paused),
    onSuccess: (next) => {
      qc.setQueryData(slackQueryKeys.presence(), next);
      void qc.invalidateQueries({ queryKey: slackQueryKeys.personalSettings() });
    },
  });

  const snapshot = presenceQ.data;
  if (!snapshot || !snapshot.connected || !snapshot.focusStatusEnabled) {
    return null;
  }
  if (!snapshot.active && !snapshot.paused) {
    return null;
  }

  return (
    <Surface
      tone="card"
      shape="medium"
      pad="none"
      role="status"
      aria-live="polite"
      className="inline-flex min-h-9 max-w-full items-center gap-2 py-1 pr-1 pl-3"
    >
      <DecorativeIcon
        icon={MessageSquare}
        variant="inline"
        className="text-on-surface-variant w-auto shrink-0 [&>svg]:size-3.5"
      />
      <Text token="label-medium" truncate className="font-mono tabular-nums">
        {formatIndicatorSummary(snapshot)}
      </Text>
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        disabled={togglePause.isPending}
        onClick={() => {
          togglePause.mutate(!snapshot.paused);
        }}
      >
        <DecorativeIcon
          icon={snapshot.paused ? Play : Pause}
          variant="inline"
          className="w-auto [&>svg]:size-3.5"
        />
        {snapshot.paused ? 'Resume sync' : 'Pause sync'}
      </Button>
    </Surface>
  );
}
