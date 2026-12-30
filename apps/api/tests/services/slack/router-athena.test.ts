import { describe, expect, it, vi } from 'vitest';

import { MockSlackClient } from '@docket/integrations';

import { routeSlackInteraction } from '../../../src/services/slack/router';

describe('Slack router-athena block actions', () => {
  it('rejects invalid JSON, handles unlinked callers, and falls back for unhandled control actions', async () => {
    const resolveBotClient = vi.fn().mockResolvedValue(new MockSlackClient());
    const resolveCaller = vi.fn().mockResolvedValue({
      userId: 'u1',
      organizationId: 'org_1',
      actorId: 'a1',
      integrationId: 'int_1',
      teamId: 'T1',
      slackUserId: 'U1',
    });

    await expect(
      routeSlackInteraction(
        {
          rawBody: '',
          receivedAt: new Date(),
          payload: {
            type: 'block_actions',
            team: { id: 'T1' },
            user: { id: 'U1' },
            channel: { id: 'C1' },
            actions: [{ action_id: 'docket_qc_draft_with_athena', value: 'not-json' }],
          },
        },
        { resolveCaller, resolveBotClient },
      ),
    ).resolves.toMatchObject({
      status: 200,
      body: { ok: false, message: 'Invalid draft request.' },
    });

    await expect(
      routeSlackInteraction(
        {
          rawBody: '',
          receivedAt: new Date(),
          payload: {
            type: 'block_actions',
            team: { id: 'T1' },
            user: { id: 'U1' },
            channel: { id: 'C1' },
            actions: [{ action_id: 'docket_qc_draft_with_athena', value: '{}' }],
          },
        },
        { resolveCaller: vi.fn().mockResolvedValue(null), resolveBotClient },
      ),
    ).resolves.toMatchObject({ status: 200, body: { ok: false } });

    await expect(
      routeSlackInteraction(
        {
          rawBody: '',
          receivedAt: new Date(),
          payload: {
            type: 'block_actions',
            team: { id: 'T1' },
            user: { id: 'U1' },
            channel: { id: 'C1' },
            actions: [{ action_id: 'athena_stop', value: 'tok_stop' }],
          },
        },
        { resolveBotClient },
      ),
    ).resolves.toMatchObject({
      status: 200,
      body: { ok: true, message: 'Athena control action recorded.' },
    });
  });
});
