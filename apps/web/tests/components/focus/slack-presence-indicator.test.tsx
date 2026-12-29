import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SlackPresenceIndicator } from '../../../src/components/focus/slack-presence-indicator';
import type { SlackPresenceSnapshot } from '../../../src/components/settings/slack-settings-client';
import { makeQueryWrapper } from '../../support/query';

const EXPIRES_AT = new Date(2026, 11, 29, 15, 30, 0);
const EXPIRES_EPOCH_S = Math.floor(EXPIRES_AT.getTime() / 1000);

function makeSnapshot(overrides: Partial<SlackPresenceSnapshot> = {}): SlackPresenceSnapshot {
  return {
    connected: true,
    paused: false,
    active: true,
    focusStatusEnabled: true,
    dndEnabled: true,
    workScheduleSyncEnabled: true,
    teamId: 'T123',
    workspaceName: 'Hypertext Studio',
    activeSource: 'focus',
    statusText: 'Focusing',
    statusEmoji: ':dart:',
    statusExpiration: EXPIRES_EPOCH_S,
    dndActive: true,
    privacyLevel: 'project',
    orgCeiling: 'project',
    effectivePrivacyLevel: 'project',
    allowPersonalTitles: false,
    personalCaptureEmoji: null,
    ...overrides,
  };
}

function renderIndicator() {
  const { wrapper: Wrapper } = makeQueryWrapper();
  return render(
    <Wrapper>
      <SlackPresenceIndicator pollIntervalMs={0} />
    </Wrapper>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('SlackPresenceIndicator', () => {
  it('renders active Focus status, expiration time, DND flag, and pause button', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json(makeSnapshot(), { status: 200 }),
    );

    renderIndicator();

    expect(await screen.findByText('Slack · Focusing until 15:30 · DND on')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause sync' })).toBeInTheDocument();
  });

  it('omits DND label when snooze is inactive', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json(makeSnapshot({ dndActive: false, statusText: 'Focusing · Launch' }), {
        status: 200,
      }),
    );

    renderIndicator();

    expect(await screen.findByText('Slack · Focusing · Launch until 15:30')).toBeInTheDocument();
  });

  it('pauses and resumes sync when clicked', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(makeSnapshot(), { status: 200 }))
      .mockResolvedValueOnce(
        Response.json(makeSnapshot({ paused: true, active: false, dndActive: false }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        Response.json(makeSnapshot({ paused: false, active: true, dndActive: true }), {
          status: 200,
        }),
      );

    renderIndicator();

    const pauseBtn = await screen.findByRole('button', { name: 'Pause sync' });
    fireEvent.click(pauseBtn);

    expect(await screen.findByText('Slack · Sync paused')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/v1/me/slack/presence/pause',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ paused: true }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Resume sync' }));
    expect(await screen.findByText('Slack · Focusing until 15:30 · DND on')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/v1/me/slack/presence/pause',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ paused: false }),
      }),
    );
  });

  it('renders nothing when disconnected, disabled, or inactive', async () => {
    const cases: SlackPresenceSnapshot[] = [
      makeSnapshot({ connected: false }),
      makeSnapshot({ focusStatusEnabled: false }),
      makeSnapshot({ active: false, paused: false }),
    ];

    for (const snapshot of cases) {
      cleanup();
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(snapshot, { status: 200 }));
      const { container } = renderIndicator();
      await waitFor(() => {
        expect(globalThis.fetch).toHaveBeenCalled();
      });
      expect(container).toBeEmptyDOMElement();
    }
  });
});
