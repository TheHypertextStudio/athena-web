/**
 * Behavior tests for the unified onboarding wizard across personal Free, personal Pro trial,
 * team, and social-passkey forks.
 */
import type { PublicConfigOut } from '@docket/identity-access/public-config-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthenticationInterlockProvider } from '../../../src/components/authentication-interlock';
import { queryKeys } from '../../../src/lib/query-keys';
import { jsonResponse } from '../../support/http';

const {
  push,
  orgPost,
  trialPost,
  rolesGet,
  invitationsPost,
  acceptancePost,
  recoveryGet,
  recoveryPost,
  hubPrefsPatch,
  workScheduleGet,
  workSchedulePut,
  scheduleWeekPut,
  capturePost,
  dailyPlanPost,
  listUserPasskeys,
  addPasskey,
} = vi.hoisted(() => ({
  push: vi.fn(),
  orgPost: vi.fn(),
  trialPost: vi.fn(),
  rolesGet: vi.fn(),
  invitationsPost: vi.fn(),
  acceptancePost: vi.fn(),
  recoveryGet: vi.fn(),
  recoveryPost: vi.fn(),
  hubPrefsPatch: vi.fn(),
  workScheduleGet: vi.fn(),
  workSchedulePut: vi.fn(),
  scheduleWeekPut: vi.fn(),
  capturePost: vi.fn(),
  dailyPlanPost: vi.fn(),
  listUserPasskeys: vi.fn(),
  addPasskey: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('../../../src/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { id: 'u1', name: 'Ada Lovelace' } } }),
  passkey: { addPasskey },
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      orgs: Object.assign(((): Record<string, never> => ({}))(), {
        $post: orgPost,
        ':orgId': {
          billing: { trial: { $post: trialPost } },
          roles: { $get: rolesGet },
          members: { invitations: { $post: invitationsPost } },
          capture: { $post: capturePost },
        },
      }),
      invitations: { ':token': { acceptance: { $post: acceptancePost } } },
      'daily-plan': { $post: dailyPlanPost },
      hub: { preferences: { $patch: hubPrefsPatch } },
      'schedule-week': { preferences: { $put: scheduleWeekPut } },
      me: {
        passkeys: { $get: listUserPasskeys },
        'recovery-codes': { $get: recoveryGet, $post: recoveryPost },
        'work-location': {
          schedule: { $get: workScheduleGet, $put: workSchedulePut },
        },
      },
    },
  },
}));

import OnboardingPage from '../../../src/app/onboarding/page';

function renderPage(ui: ReactElement): ReturnType<typeof render> {
  const config: PublicConfigOut = {
    appMode: 'local',
    oauthProviders: [],
    appleAppClientId: null,
    passkeyRpId: null,
    legacyPasskeyRpId: null,
    googleServerClientId: null,
    connectors: [],
    mcpUrl: null,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.publicConfig(), config);
  return render(
    <AuthenticationInterlockProvider>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </AuthenticationInterlockProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  recoveryGet.mockResolvedValue(jsonResponse(true, { enabled: false, remaining: 0 }));
  recoveryPost.mockResolvedValue(
    jsonResponse(true, {
      codes: [
        'AAAA-1111',
        'BBBB-2222',
        'CCCC-3333',
        'DDDD-4444',
        'EEEE-5555',
        'FFFF-6666',
        'GGGG-7777',
        'HHHH-8888',
      ],
    }),
  );
  listUserPasskeys.mockResolvedValue(jsonResponse(true, { items: [{ id: 'pk_1' }] }));
  trialPost.mockResolvedValue(jsonResponse(true, { productKey: 'docket_pro', status: 'trialing' }));
  rolesGet.mockResolvedValue(jsonResponse(true, { items: [{ id: 'role_mem', key: 'member' }] }));
  invitationsPost.mockResolvedValue(jsonResponse(true, { id: 'inv_1' }));
  acceptancePost.mockResolvedValue(jsonResponse(true, { organizationId: 'org_acme' }));
  hubPrefsPatch.mockResolvedValue(jsonResponse(true, {}));
  workScheduleGet.mockResolvedValue(jsonResponse(true, { versions: [], exceptions: [] }));
  workSchedulePut.mockResolvedValue(jsonResponse(true, { id: 'plan_1' }));
  scheduleWeekPut.mockResolvedValue(jsonResponse(true, {}));
  capturePost.mockResolvedValue(jsonResponse(true, { id: 'task_1' }));
  dailyPlanPost.mockResolvedValue(jsonResponse(true, { id: 'dp_1' }));
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

async function passRecoveryStep(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByText('AAAA-1111')).toBeTruthy();
  });
  fireEvent.click(screen.getByRole('button', { name: 'I saved these codes' }));
}

describe('OnboardingPage — personal forks', () => {
  it('completes the Personal Free fork without calling billing trial or Meet Athena', async () => {
    orgPost.mockResolvedValue(
      jsonResponse(true, { organization: { id: 'org_personal', name: 'Personal' } }),
    );
    renderPage(<OnboardingPage />);

    await passRecoveryStep();

    fireEvent.click(screen.getByText('Just me'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Choose Free on the Plan step.
    fireEvent.click(screen.getByText('Free'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(orgPost).toHaveBeenCalledWith({
        json: expect.objectContaining({ isPersonal: true, intent: 'personal' }),
      });
    });
    expect(trialPost).not.toHaveBeenCalled();

    // Free fork skips Connect and lands directly on Workday.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Your workday' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'What matters most today?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enter Today' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/today');
    });
  });

  it('activates the 14-day Pro trial, introduces Athena, and saves Athena mode', async () => {
    orgPost.mockResolvedValue(
      jsonResponse(true, { organization: { id: 'org_pro', name: 'Personal' } }),
    );
    renderPage(<OnboardingPage />);

    await passRecoveryStep();

    fireEvent.click(screen.getByText('Just me'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Pro trial is pre-selected on the Plan step.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(trialPost).toHaveBeenCalledWith({ param: { orgId: 'org_pro' } });
    });

    // Connect step appears.
    await waitFor(() => {
      expect(screen.getByText('Notion')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));

    // Work schedule step appears.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Your workday' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }));

    // Meet Athena step clearly introduces Athena before asking for mode.
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Meet Athena, your AI planning assistant' }),
      ).toBeTruthy();
    });
    expect(screen.getByLabelText('What Athena does')).toBeTruthy();
    fireEvent.click(screen.getByText('Suggest only'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(hubPrefsPatch).toHaveBeenCalledWith({
        json: { athena: { approvalMode: 'suggest_only' } },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'What matters most today?' })).toBeTruthy();
    });
  });
});

describe('OnboardingPage — team fork & social passkey', () => {
  it('creates team workspace with trial, invites teammates, and offers passkey when missing', async () => {
    listUserPasskeys.mockResolvedValue(jsonResponse(true, { items: [] }));
    addPasskey.mockResolvedValue({ data: { id: 'pk_new' }, error: null });
    orgPost.mockResolvedValue(
      jsonResponse(true, { organization: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', name: 'Acme' } }),
    );
    renderPage(<OnboardingPage />);

    await passRecoveryStep();

    fireEvent.click(screen.getByText('Startup or business'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => {
      expect(trialPost).toHaveBeenCalledWith({ param: { orgId: '01ARZ3NDEKTSV4RRFFQ69G5FAW' } });
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Invite your team' })).toBeTruthy();
    });
    fireEvent.change(screen.getByPlaceholderText('teammate@company.com'), {
      target: { value: 'grace@acme.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 invite' }));

    await waitFor(() => {
      expect(invitationsPost).toHaveBeenCalledWith({
        param: { orgId: '01ARZ3NDEKTSV4RRFFQ69G5FAW' },
        json: { email: 'grace@acme.com', roleId: 'role_mem' },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Import existing work' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Your workday' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Meet Athena, your AI planning assistant' }),
      ).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'What matters most today?' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enter Today' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(push).toHaveBeenCalledWith('/today');
  });

  it('offers the Nonprofit or community fork and seeds nonprofit vocabulary', async () => {
    orgPost.mockResolvedValue(
      jsonResponse(true, {
        organization: {
          id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
          name: 'Civic Lab',
          vocabulary: { preset: 'nonprofit' },
        },
      }),
    );
    renderPage(<OnboardingPage />);

    await passRecoveryStep();

    fireEvent.click(screen.getByText('Nonprofit or community'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Civic Lab' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => {
      expect(orgPost).toHaveBeenCalledWith({
        json: {
          isPersonal: false,
          name: 'Civic Lab',
          intent: 'nonprofit',
          vocabulary: 'nonprofit',
        },
      });
    });
  });
});

describe('OnboardingPage — invited person', () => {
  it('asks only for recovery codes, then joins the workspace', async () => {
    window.history.replaceState(
      null,
      '',
      '/onboarding?stepOffset=3&callbackURL=%2Finvitations%2Ftok-abc',
    );
    renderPage(<OnboardingPage />);

    expect(screen.getByText('Step 4 of 4')).toBeTruthy();
    await passRecoveryStep();

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_acme/my-work');
    });
    expect(acceptancePost).toHaveBeenCalledWith({ param: { token: 'tok-abc' } });
    expect(orgPost).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', () => Promise.resolve(jsonResponse(false, {}))],
    ['unreachable', () => Promise.reject(new Error('offline'))],
  ])('opens the invitation, which says why, when joining is %s', async (_, outcome) => {
    acceptancePost.mockImplementation(outcome);
    window.history.replaceState(null, '', '/onboarding?callbackURL=%2Finvitations%2Ftok-abc');
    renderPage(<OnboardingPage />);

    await passRecoveryStep();

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/invitations/tok-abc');
    });
  });

  it('adds the passkey step when the account has none', async () => {
    window.history.replaceState(null, '', '/onboarding?callbackURL=%2Finvitations%2Ftok-abc');
    listUserPasskeys.mockResolvedValue(jsonResponse(true, { items: [] }));
    renderPage(<OnboardingPage />);

    await screen.findByText('Step 1 of 2');
    await passRecoveryStep();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_acme/my-work');
    });
  });

  it.each(['https://evil.example/invitations/tok', '//evil.example/invitations/tok', '/today'])(
    'runs ordinary setup for %s',
    async (target) => {
      window.history.replaceState(
        null,
        '',
        `/onboarding?${new URLSearchParams({ callbackURL: target }).toString()}`,
      );
      renderPage(<OnboardingPage />);

      await passRecoveryStep();

      expect(await screen.findByRole('heading', { name: 'How will you use Docket?' })).toBeTruthy();
      expect(push).not.toHaveBeenCalled();
    },
  );
});
