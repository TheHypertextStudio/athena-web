import type * as IntegrationsModule from '@docket/integrations';
import { ConnectorError, SlackApiError } from '@docket/integrations';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  findSlackAgentIntegration,
  resolveSlackAgentInstall,
  assertSlackFeatureAllowed,
  slackPublish,
} = vi.hoisted(() => ({
  findSlackAgentIntegration: vi.fn(),
  resolveSlackAgentInstall: vi.fn(),
  assertSlackFeatureAllowed: vi.fn(),
  slackPublish: vi.fn(),
}));

vi.mock('../../src/lib/linear-agent-credential', () => ({
  findLinearAgentIntegration: vi.fn(),
  buildLinearAgentPortForIntegration: vi.fn(),
}));

vi.mock('../../src/lib/slack-agent-credential', () => ({
  findSlackAgentIntegration,
  resolveSlackAgentInstall,
}));

vi.mock('../../src/lib/slack-entitlements', () => ({
  assertSlackFeatureAllowed,
}));

vi.mock('@docket/integrations', async (importOriginal) => {
  const actual = await importOriginal<typeof IntegrationsModule>();
  return {
    ...actual,
    slackAgentSurface: {
      ...actual.slackAgentSurface,
      publish: slackPublish,
    },
  };
});

import {
  ExternalAgentInstallationError,
  publishExternalAgentOutput,
} from '../../src/lib/external-agent-publisher';
import { ProductRequiredError } from '../../src/error';

const baseRequest = {
  provider: 'slack' as const,
  organizationId: '01KY1N724K30F3MCPQMRC7GVD3',
  session: {
    id: 'C0987654:1735400000.000100',
    channelId: 'C0987654',
    threadTs: '1735400000.000100',
  },
  kind: 'activity' as const,
  output: { text: 'Athena replied.' },
};

beforeEach(() => {
  vi.clearAllMocks();
  assertSlackFeatureAllowed.mockResolvedValue(undefined);
  findSlackAgentIntegration.mockResolvedValue({ id: 'int_1', status: 'connected' });
  resolveSlackAgentInstall.mockResolvedValue({
    teamId: 'T1',
    botUserId: 'U_BOT',
    botToken: 'xoxb-live',
    signingSecret: 'sec',
  });
  slackPublish.mockResolvedValue({ id: '1735400001.000200' });
});

describe('Slack external agent publisher', () => {
  it('enforces paid entitlement before resolving Slack credentials', async () => {
    assertSlackFeatureAllowed.mockRejectedValue(new ProductRequiredError());
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBeInstanceOf(
      ProductRequiredError,
    );
    expect(findSlackAgentIntegration).not.toHaveBeenCalled();
  });

  it('throws ExternalAgentInstallationError when disconnected or missing bot grant', async () => {
    findSlackAgentIntegration.mockResolvedValue({ id: 'int_1', status: 'error' });
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBeInstanceOf(
      ExternalAgentInstallationError,
    );

    findSlackAgentIntegration.mockResolvedValue({ id: 'int_1', status: 'connected' });
    resolveSlackAgentInstall.mockResolvedValue(null);
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBeInstanceOf(
      ExternalAgentInstallationError,
    );
  });

  it('returns session metadata on prepare_session and short-circuits mock-bot tokens', async () => {
    await expect(
      publishExternalAgentOutput({
        ...baseRequest,
        kind: 'prepare_session',
        externalUrl: 'https://app.clearthedocket.com/sessions/s1',
      }),
    ).resolves.toEqual({
      id: baseRequest.session.id,
      url: 'https://app.clearthedocket.com/sessions/s1',
    });

    resolveSlackAgentInstall.mockResolvedValue({
      teamId: 'T1',
      botUserId: 'U_BOT',
      botToken: 'mock-bot',
      signingSecret: 'sec',
    });
    await expect(publishExternalAgentOutput(baseRequest)).resolves.toEqual({
      id: 'mock-ts-1735400000.000100',
    });
    expect(slackPublish).not.toHaveBeenCalled();
  });

  it('publishes live Slack output and maps auth failures to ExternalAgentInstallationError', async () => {
    await expect(publishExternalAgentOutput(baseRequest)).resolves.toEqual({
      id: '1735400001.000200',
    });

    slackPublish.mockRejectedValueOnce(new SlackApiError('chat.postMessage', 'token_revoked', 200));
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBeInstanceOf(
      ExternalAgentInstallationError,
    );

    slackPublish.mockRejectedValueOnce(
      new ConnectorError('Unauthorized', { provider: 'linear', kind: 'auth' }),
    );
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBeInstanceOf(
      ExternalAgentInstallationError,
    );

    const transient = new Error('temporary network error');
    slackPublish.mockRejectedValueOnce(transient);
    await expect(publishExternalAgentOutput(baseRequest)).rejects.toBe(transient);
  });
});
