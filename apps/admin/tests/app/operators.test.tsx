// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  sessionGet: vi.fn(),
  usersGet: vi.fn(),
  staffPost: vi.fn(),
  staffDelete: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    admin: {
      session: { $get: mocks.sessionGet },
      users: { $get: mocks.usersGet },
      staff: {
        $get: mocks.get,
        $post: mocks.staffPost,
        ':id': { $delete: mocks.staffDelete },
      },
    },
  },
}));

vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({
    data: { user: { id: 'user-self', email: 'self@example.com' } },
    isPending: false,
  }),
}));

// `QueryErrorBanner` offers a sign-in route when a read is refused, so the screen needs a
// router mounted even though nothing here navigates.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import OperatorsPage from '@/app/(admin)/operators/page';
import { withQueryClient } from '../support/query-harness';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** Fields a case overrides on the default roster row. */
type OperatorOverrides = Partial<Record<string, unknown>> & { userEmail?: string };

/** One roster row, defaulting to a manually granted superadmin. */
function operator(overrides: OperatorOverrides = {}): Record<string, unknown> {
  return {
    id: `staff-${overrides.userEmail ?? 'a'}`,
    userId: 'user-1',
    role: 'superadmin',
    userName: 'Ada Lovelace',
    userEmail: 'ada@example.com',
    createdAt: '2026-08-01T00:00:00.000Z',
    managedBy: 'manual',
    groupsSyncedAt: null,
    ...overrides,
  };
}

/** A successful roster response. */
function rosterOk(items: readonly unknown[]): unknown {
  return { ok: true, status: 200, json: () => Promise.resolve({ items, total: items.length }) };
}

describe('operator roster', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessionGet.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          userId: 'user-self',
          staffUserId: 'staff-self',
          role: 'superadmin',
        }),
    });
    mocks.usersGet.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ items: [], total: 0 }),
    });
    mocks.staffPost.mockResolvedValue({
      ok: true,
      status: 201,
      json: () => Promise.resolve(operator({ id: 'staff-new', userId: 'usr_9' })),
    });
    mocks.staffDelete.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(operator()),
    });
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

  /**
   * Render and settle the roster read.
   *
   * @remarks
   * The screen reads through the query layer, which resolves over several microtask turns rather
   * than the single turn a bare `fetch` in an effect took. Flushing a fixed number of turns keeps
   * the helper synchronous-looking without a timer.
   */
  async function render(): Promise<void> {
    await act(async () => {
      root.render(withQueryClient(<OperatorsPage />));
    });
    // Settle on the outcome rather than on a fixed number of turns: the read resolves over a
    // variable number of microtask turns, and a fixed count passes or fails by timing.
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (
        container.querySelector('[aria-busy], [aria-hidden="true"] [data-slot="skeleton"]') === null
      ) {
        return;
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it('distinguishes a manual grant from one the Workspace sync owns', async () => {
    mocks.get.mockResolvedValue(
      rosterOk([
        operator(),
        operator({
          userEmail: 'ops@example.com',
          role: 'support',
          managedBy: 'google_group',
          groupsSyncedAt: '2026-09-01T00:00:00.000Z',
        }),
      ]),
    );

    await render();

    // Provenance is the column this screen exists for: a synced row's tier follows its group,
    // so revoking it here would be undone within minutes.
    const rows = Array.from(
      container.querySelectorAll('[role="group"][aria-label="Operators"] > *'),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Granted here');
    expect(rows[1]?.textContent).toContain('Workspace group');
  });

  it('warns when no manually granted superadmin is left to recover with', async () => {
    mocks.get.mockResolvedValue(
      rosterOk([
        operator({ managedBy: 'google_group', groupsSyncedAt: '2026-09-01T00:00:00.000Z' }),
      ]),
    );

    await render();

    expect(container.querySelector('[role="status"]')).not.toBeNull();
  });

  it('stays quiet while a break-glass superadmin remains', async () => {
    mocks.get.mockResolvedValue(rosterOk([operator()]));

    await render();

    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('surfaces owned copy when the roster is refused, without leaking provider detail', async () => {
    mocks.get.mockResolvedValue({
      ok: false,
      status: 403,
      json: () => Promise.resolve({ detail: 'provider detail that must stay private' }),
    });

    await render();

    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.textContent).not.toContain('provider detail that must stay private');
  });

  it('allows superadmins to grant operator access and shows revoke only for manual non-self rows', async () => {
    mocks.get.mockResolvedValue(
      rosterOk([
        operator({ id: 'staff-self', userId: 'user-self', userEmail: 'self@example.com' }),
        operator({ id: 'staff-manual', userId: 'user-2', userEmail: 'manual@example.com' }),
        operator({
          id: 'staff-group',
          userId: 'user-3',
          userEmail: 'group@example.com',
          managedBy: 'google_group',
        }),
      ]),
    );

    await render();

    const revokeButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent === 'Revoke',
    );
    expect(revokeButtons).toHaveLength(1);

    const userIdInput = container.querySelector('#operator-user-id');
    expect(userIdInput).not.toBeNull();
    const form = userIdInput?.closest('form');
    expect(form).not.toBeNull();

    await act(async () => {
      if (!(userIdInput instanceof HTMLInputElement)) return;
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') as
        { readonly set?: (this: HTMLInputElement, v: string) => void } | undefined;
      desc?.set?.call(userIdInput, 'usr_42');
      userIdInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    await vi.waitFor(() => {
      expect(mocks.staffPost).toHaveBeenCalledWith({
        json: { userId: 'usr_42', role: 'support' },
      });
    });
  });
});
