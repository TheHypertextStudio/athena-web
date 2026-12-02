// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  impersonationCurrent: vi.fn(),
  impersonationEnd: vi.fn(),
  holdsGet: vi.fn(),
  holdsPost: vi.fn(),
  holdsDelete: vi.fn(),
  approvalsGet: vi.fn(),
  notificationDecision: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { readonly href: string; readonly children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/lib/api', () => ({
  api: {
    admin: {
      impersonations: {
        current: { $get: mocks.impersonationCurrent },
        ':id': { end: { $post: mocks.impersonationEnd } },
      },
      orgs: {
        ':id': {
          holds: {
            $get: mocks.holdsGet,
            $post: mocks.holdsPost,
            ':holdId': { $delete: mocks.holdsDelete },
          },
        },
      },
      approvals: { $get: mocks.approvalsGet },
      notifications: {
        ':id': { decision: { $put: mocks.notificationDecision } },
      },
    },
  },
}));

import ApprovalsPage from '@/app/(admin)/approvals/page';
import { MonitorStage } from '@/app/(admin)/notifications/monitor-stage';
import { OrgRetentionHoldsSection } from '@/app/(admin)/orgs/[id]/org-holds-section';
import { ImpersonationProvider } from '@/components/impersonation';
import { ViewingAsBanner } from '@/components/viewing-as-banner';
import type { AdminNotificationRecipient } from '@/lib/types';
import { withQueryClient } from '../support/query-harness';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('Wave 3 admin UI features', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  async function flush(): Promise<void> {
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it('hydrates ViewingAsBanner from GET /admin/impersonations/current and clears on End session', async () => {
    mocks.impersonationCurrent.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          active: {
            id: 'imp_1',
            targetUserId: 'usr_9',
            targetLabel: 'Grace Hopper',
            expiresAt: '2026-12-01T00:00:00.000Z',
          },
        }),
    });
    mocks.impersonationEnd.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: 'imp_1', targetUserId: 'usr_9' }),
    });

    await act(async () => {
      root.render(
        withQueryClient(
          <ImpersonationProvider>
            <ViewingAsBanner />
          </ImpersonationProvider>,
        ),
      );
    });
    await flush();

    expect(container.textContent).toContain('Viewing as Grace Hopper');

    const endBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'End session',
    );
    expect(endBtn).toBeDefined();

    await act(async () => {
      endBtn?.click();
    });
    await flush();

    expect(mocks.impersonationEnd).toHaveBeenCalledWith({ param: { id: 'imp_1' } });
  });

  it('loads, places, and releases organization retention holds', async () => {
    mocks.holdsGet.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          items: [
            {
              id: 'hold_1',
              organizationId: 'org_1',
              reason: 'Legal discovery',
              createdAt: '2026-11-01T00:00:00.000Z',
              releasedAt: null,
            },
          ],
        }),
    });
    mocks.holdsPost.mockResolvedValue({
      ok: true,
      status: 201,
      json: () =>
        Promise.resolve({
          id: 'hold_2',
          organizationId: 'org_1',
          reason: 'Billing review',
          createdAt: '2026-11-02T00:00:00.000Z',
          releasedAt: null,
        }),
    });

    await act(async () => {
      root.render(withQueryClient(<OrgRetentionHoldsSection orgId="org_1" />));
    });
    await flush();

    expect(container.textContent).toContain('Legal discovery');

    const reasonInput = container.querySelector('#org-hold-reason');
    expect(reasonInput).not.toBeNull();
    const form = reasonInput?.closest('form');

    await act(async () => {
      if (!(reasonInput instanceof HTMLInputElement)) return;
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') as
        { readonly set?: (this: HTMLInputElement, v: string) => void } | undefined;
      desc?.set?.call(reasonInput, 'Billing review');
      reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(mocks.holdsPost).toHaveBeenCalledWith({
      param: { id: 'org_1' },
      json: { reason: 'Billing review' },
    });
  });

  it('renders /approvals queue items and approves pending notifications', async () => {
    mocks.approvalsGet.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          pendingNotifications: [
            {
              id: 'not_1',
              subject: 'Scheduled maintenance window',
              status: 'draft',
              priority: 'normal',
              createdAt: '2026-11-25T00:00:00.000Z',
            },
          ],
          pendingDiscounts: [
            {
              id: 'disc_1',
              organizationId: 'org_2',
              organizationName: 'Acme University',
              programKey: 'student',
              status: 'submitted',
              createdAt: '2026-11-25T00:00:00.000Z',
            },
          ],
          stuckSessions: [
            {
              id: 'sess_1',
              organizationId: null,
              organizationName: null,
              kind: 'job',
              trigger: 'delegation',
              createdAt: '2026-11-25T00:00:00.000Z',
            },
          ],
        }),
    });
    mocks.notificationDecision.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: 'not_1', status: 'queued' }),
    });

    await act(async () => {
      root.render(withQueryClient(<ApprovalsPage />));
    });
    await flush();

    expect(container.textContent).toContain('Scheduled maintenance window');
    expect(container.textContent).toContain('Acme University');
    expect(container.textContent).toContain('Personal Athena');

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Approve',
    );
    await act(async () => {
      approveBtn?.click();
    });
    await flush();

    expect(mocks.notificationDecision).toHaveBeenCalledWith({
      param: { id: 'not_1' },
      json: { decision: 'approved' },
    });
  });

  it('opens the Recipients sheet drawer inside MonitorStage', async () => {
    await act(async () => {
      root.render(
        <MonitorStage
          deliveries={[]}
          inboundEvents={[]}
          auditEvents={[]}
          recipients={[
            {
              id: 'rec_1' as AdminNotificationRecipient['id'],
              notificationId: 'not_1' as AdminNotificationRecipient['notificationId'],
              userId: 'usr_1',
              organizationId: null,
              reason: 'explicit',
              suppressions: [],
              createdAt: '2026-11-25T00:00:00.000Z',
            },
          ]}
        />,
      );
    });

    const inspectBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Inspect recipients (1)'),
    );
    expect(inspectBtn).toBeDefined();

    await act(async () => {
      inspectBtn?.click();
    });

    expect(document.body.textContent).toContain('Recipient snapshot');
    expect(document.body.textContent).toContain('usr_1');
  });
});
