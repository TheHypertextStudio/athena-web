import { beforeEach, describe, expect, it, vi } from 'vitest';

class RedirectSignal extends Error {
  constructor(readonly destination: string) {
    super('redirect');
  }
}

const { readServerSessionMock, redirectMock, cookiesMock, orgsGet, prefsGet } = vi.hoisted(() => ({
  readServerSessionMock: vi.fn(),
  redirectMock: vi.fn(),
  cookiesMock: vi.fn(),
  orgsGet: vi.fn(),
  prefsGet: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('next/headers', () => ({ cookies: cookiesMock }));
vi.mock('../../src/lib/server-session', () => ({ readServerSession: readServerSessionMock }));
vi.mock('../../src/lib/query-server', () => ({
  getServerApi: async () => ({
    v1: {
      orgs: { $get: orgsGet },
      hub: { preferences: { $get: prefsGet } },
    },
  }),
}));

import HomePage from '../../src/app/(marketing)/page';

async function runRoot(): Promise<string> {
  try {
    await HomePage();
  } catch (caught) {
    if (caught instanceof RedirectSignal) return caught.destination;
    throw caught;
  }
  throw new Error('/ rendered instead of redirecting');
}

beforeEach(() => {
  readServerSessionMock.mockResolvedValue({
    state: 'authenticated',
    user: { userId: 'user_1', name: 'Ada', email: 'ada@example.com', image: null },
  });
  redirectMock.mockImplementation((destination: string): never => {
    throw new RedirectSignal(destination);
  });
  cookiesMock.mockResolvedValue({ get: () => undefined });
  orgsGet.mockResolvedValue({
    ok: true,
    json: async () => ({ items: [{ id: 'org_1' }], nextCursor: undefined }),
  });
  prefsGet.mockResolvedValue({ ok: true, json: async () => ({ landing: 'hub' }) });
});

describe('root landing preference redirects', () => {
  it('honors a saved pinned org landing preference when accessible', async () => {
    prefsGet.mockResolvedValue({ ok: true, json: async () => ({ landing: { orgId: 'org_1' } }) });
    await expect(runRoot()).resolves.toBe('/orgs/org_1/my-work');
  });

  it('honors landing last from the last-org cookie when accessible', async () => {
    prefsGet.mockResolvedValue({ ok: true, json: async () => ({ landing: 'last' }) });
    cookiesMock.mockResolvedValue({
      get: (name: string) => (name === 'docket_last_org' ? { value: 'org_1' } : undefined),
    });
    await expect(runRoot()).resolves.toBe('/orgs/org_1/my-work');
  });

  it('falls back to /today when the saved org is inaccessible', async () => {
    prefsGet.mockResolvedValue({ ok: true, json: async () => ({ landing: { orgId: 'org_999' } }) });
    await expect(runRoot()).resolves.toBe('/today');
  });
});
