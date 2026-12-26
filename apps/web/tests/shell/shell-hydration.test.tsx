/**
 * The shell's first browser render must match the server's HTML.
 *
 * React discards the whole server-rendered page when one text node differs. The last-used workspace
 * is the value most likely to differ, because the browser also keeps it in storage the server
 * cannot read. An account with one workspace never shows the fault, so these tests use two.
 */
import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The props the mocked link renders. */
interface MockLinkProps {
  readonly children: ReactNode;
  readonly href: string;
  readonly className?: string;
}

const { orgsGet, pathnameState, requireAuthentication, sessionState } = vi.hoisted(() => ({
  orgsGet: vi.fn(),
  pathnameState: { value: '/today' },
  requireAuthentication: vi.fn(),
  sessionState: {
    data: null as null | { user: { id: string; name: string; email: string } },
    isPending: true,
    error: null as null | { status: number },
    refetch: vi.fn(),
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

// The URL is read through the app's own location source rather than Next's router, so that is what
// a test presents. See `src/lib/app-location.tsx`.
vi.mock('../../src/lib/app-location', () => ({
  useAppPathname: () => pathnameState.value,
  useAppSearchParams: () => new URLSearchParams(),
}));

vi.mock('next/link', () => ({
  default: ({ children, href, className }: MockLinkProps) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('../../src/lib/auth-client', () => ({
  authClient: { useSession: () => sessionState },
  probeSession: vi.fn(),
  useSession: () => sessionState,
  signOut: vi.fn(),
}));

vi.mock('../../src/lib/api', () => ({
  api: { v1: { orgs: { $get: orgsGet } } },
}));

vi.mock('../../src/components/authentication-interlock', () => ({
  useAuthenticationInterlock: () => ({ requireAuthentication }),
  useOptionalAuthenticationInterlock: () => null,
  useOptionalAuthenticationRecovery:
    () =>
    async <T,>(action: () => Promise<T>) =>
      action(),
}));

import { AppShellFrame } from '../../src/components/app-shell-frame';
import { queryKeys } from '../../src/lib/query';
import type { ServerSessionUser } from '../../src/lib/server-session';

/** The identity the `(app)` layout resolves server-side before the document is sent. */
const SERVER_SESSION: ServerSessionUser = {
  userId: 'user_1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
};

/** Roots hydrated by a test, unmounted after it. */
const hydratedRoots: Root[] = [];

beforeEach(() => {
  sessionState.data = null;
  sessionState.isPending = true;
  sessionState.error = null;
  sessionState.refetch.mockReset();
  window.localStorage.clear();
  // This suite protects fetch-independent sidebar labels and the one permitted workspace skeleton.
  // jsdom reports a 1024px viewport, which selects the rail for a first-time viewer. Pin the full
  // sidebar so the test stays about loading behavior; the rail has its own labeled-loading tests.
  window.localStorage.setItem('docket.sidebar.collapsed', '0');
  pathnameState.value = '/today';
  // Never settles: the shell must be fully usable before any of this arrives.
  orgsGet.mockReset().mockImplementation(() => new Promise(() => undefined));
  requireAuthentication.mockReset();
  window.history.replaceState({}, '', '/today');
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  }));
});

afterEach(() => {
  for (const root of hydratedRoots.splice(0)) {
    act(() => {
      root.unmount();
    });
  }
  document.body.replaceChildren();
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

describe('app shell hydration', () => {
  /** Render on the server, then hydrate in a browser whose storage names the last-used workspace. */
  async function hydrateWithStoredWorkspace(serverLastOrgId: string | null) {
    sessionState.data = {
      user: { id: 'user_1', name: 'Ada Lovelace', email: 'ada@example.com' },
    };
    sessionState.isPending = false;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.orgs(), {
      items: [
        { id: 'org_home', name: 'Home life', isPersonal: true },
        { id: 'org_studio', name: 'Studio', isPersonal: false },
      ],
    });
    const frame = (
      <QueryClientProvider client={queryClient}>
        <AppShellFrame initialSession={SERVER_SESSION} initialLastOrgId={serverLastOrgId}>
          <div>Private route content</div>
        </AppShellFrame>
      </QueryClientProvider>
    );
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(frame);
    const serverText = container.textContent;

    window.localStorage.setItem('docket:last-org:user_1', 'org_studio');
    const recovered: unknown[] = [];
    await act(async () => {
      const root = hydrateRoot(container, frame, {
        onRecoverableError: (error) => recovered.push(error),
      });
      hydratedRoots.push(root);
    });
    return { container, recovered, serverText };
  }

  it('hydrates without discarding the page when only this browser knows the last workspace', async () => {
    const { container, recovered, serverText } = await hydrateWithStoredWorkspace(null);

    expect(recovered).toEqual([]);
    expect(serverText).toContain('Home life');
    expect(container.querySelector('header')).toHaveTextContent('Studio');
    // The fallback the server had to name must not replace the saved choice.
    expect(window.localStorage.getItem('docket:last-org:user_1')).toBe('org_studio');
  });

  it('names the last workspace in the server markup when the request carries it', async () => {
    const { recovered, serverText } = await hydrateWithStoredWorkspace('org_studio');

    expect(recovered).toEqual([]);
    expect(serverText).toContain('Studio');
    expect(serverText).not.toContain('Home life');
  });
});
