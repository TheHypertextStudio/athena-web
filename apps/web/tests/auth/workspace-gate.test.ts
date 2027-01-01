/**
 * Where an account that belongs to no workspace is sent.
 *
 * @remarks
 * Someone who leaves first-run setup before their workspace exists has no other way back into it.
 * Only a confirmed empty list counts: a failed workspace read must not move anyone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { redirectMock, headersMock, getQueryData } = vi.hoisted(() => ({
  redirectMock: vi.fn((destination: string): never => {
    throw new Error(`redirect:${destination}`);
  }),
  headersMock: vi.fn(),
  getQueryData: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('next/headers', () => ({ headers: headersMock, cookies: () => new Map() }));
vi.mock('../../src/lib/server-session', () => ({
  readServerSession: async () => ({
    state: 'authenticated',
    user: { userId: 'user_1', name: 'Ada', email: 'ada@example.com', image: null },
  }),
}));
vi.mock('../../src/components/app-shell-frame', () => ({ AppShellFrame: () => null }));
vi.mock('../../src/lib/app-location', () => ({ AppLocationProvider: () => null }));
vi.mock('../../src/lib/query-server', () => ({
  getServerQueryClient: () => ({ prefetchQuery: async () => undefined, getQueryData }),
  getServerApi: async () => ({}),
  dehydrate: () => ({ queries: [] }),
}));

import AppGroupLayout from '../../src/app/(app)/layout';

function open(path: string, items: readonly unknown[] | undefined): Promise<unknown> {
  headersMock.mockResolvedValue({
    get: (name: string) => (name === 'x-docket-pathname' ? path : null),
  });
  getQueryData.mockReturnValue(items === undefined ? undefined : { items });
  return AppGroupLayout({ children: null });
}

beforeEach(() => {
  redirectMock.mockClear();
});

describe('(app) layout workspace gate', () => {
  it.each(['/today', '/tasks?view=mine', '/inbox'])(
    'returns an account with no workspace from %s to setup',
    async (path) => {
      await expect(open(path, [])).rejects.toThrow('redirect:/onboarding');
    },
  );

  it.each(['/settings/account', '/invitations/token_1', '/billing/start', '/workspaces/new'])(
    'leaves an account with no workspace on %s',
    async (path) => {
      await open(path, []);

      expect(redirectMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['the workspace read failed', undefined],
    ['the account has a workspace', [{ id: 'org_1' }]],
  ])('stays on Today when %s', async (_label, items) => {
    await open('/today', items);

    expect(redirectMock).not.toHaveBeenCalled();
  });
});
