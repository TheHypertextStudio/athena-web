/** Opening a Library item beside the page, and what Back and Close do from there. */
import '@testing-library/jest-dom/vitest';

import { TooltipProvider } from '@docket/ui/primitives';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useSyncExternalStore, type JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryItem } from '@/components/library/resource-item-data';

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const FILE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FE0';
const TASK_ID = '01ARZ3NDEKTSV4RRFFQ69G5FE1';
const PEEK = `${ORG_ID}.attachment.${FILE_ID}`;

interface Harness {
  item: unknown;
  readonly listeners: Set<() => void>;
}

const harness = vi.hoisted((): Harness => ({ item: undefined, listeners: new Set() }));

function announce(): void {
  for (const listener of harness.listeners) listener();
}

const router = {
  push: vi.fn((href: string) => {
    window.history.pushState(null, '', href);
    announce();
  }),
  replace: vi.fn((href: string) => {
    window.history.replaceState(null, '', href);
    announce();
  }),
  back: vi.fn(() => {
    window.history.back();
  }),
};

vi.mock('@/lib/interactions/navigation', () => ({ useAppRouter: () => router }));
vi.mock('@/lib/app-location', () => ({
  useAppSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        harness.listeners.add(listener);
        window.addEventListener('popstate', listener);
        return () => {
          harness.listeners.delete(listener);
          window.removeEventListener('popstate', listener);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(search);
  },
}));
vi.mock('@/components/docket-link', () => ({
  default: ({ href, ...props }: React.ComponentProps<'a'>) => <a href={href} {...props} />,
}));
vi.mock('@/components/library/resource-item-data', () => ({ libraryItemDef: () => ({}) }));
vi.mock('@/lib/query', () => ({ useApiQuery: () => ({ data: harness.item, error: null }) }));

import { ResourceLink } from '@/components/library/resource-link';
import { ResourcePeek } from '@/components/library/resource-peek';

function file(overrides: Partial<LibraryItem> = {}): unknown {
  return {
    orgId: ORG_ID,
    kind: 'attachment',
    id: FILE_ID,
    uri: `docket://library/${FILE_ID}`,
    title: 'Venue contract',
    description: null,
    sourceUrl: null,
    updatedAt: new Date().toISOString(),
    metadata: {
      kind: 'file',
      subjectType: 'task',
      subjectId: TASK_ID,
      fileName: 'venue-contract.md',
      mimeType: 'text/markdown',
      byteSize: 2048,
      downloadUrl: '/v1/download',
    },
    usedIn: [{ kind: 'project', id: 'project-1', title: 'Spring conference' }],
    usedBy: {
      groups: [
        {
          items: [
            {
              subjectType: 'task',
              subjectId: TASK_ID,
              title: 'Book the venue',
              href: `/orgs/${ORG_ID}/tasks/${TASK_ID}`,
            },
          ],
        },
      ],
    },
    excerpt: 'The deposit is due on March 3.',
    ...overrides,
  };
}

function Page(): JSX.Element {
  return (
    <TooltipProvider>
      <ResourceLink item={{ orgId: ORG_ID, kind: 'attachment', id: FILE_ID }}>
        Venue contract link
      </ResourceLink>
      <ResourcePeek />
    </TooltipProvider>
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/today?view=list');
  harness.item = file();
  vi.clearAllMocks();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('The deposit is due on March 3.', {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Library side panel', () => {
  it('opens over the page with the item, its opening text and where it is used', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('link', { name: 'Venue contract link' }));

    const panel = await screen.findByRole('dialog', { name: 'Venue contract' });
    expect(window.location.search).toBe(`?view=list&resource=${PEEK}`);
    expect(await within(panel).findByText('The deposit is due on March 3.')).toBeInTheDocument();
    expect(within(panel).getByText(/MD · 2\.0 KB/)).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /Book the venue/ })).toHaveAttribute(
      'href',
      `/orgs/${ORG_ID}/tasks/${TASK_ID}`,
    );
    fireEvent.click(within(panel).getByRole('button', { name: '+1' }));
    expect(await screen.findByRole('link', { name: /Spring conference/ })).toHaveAttribute(
      'href',
      `/orgs/${ORG_ID}/projects/project-1`,
    );
    expect(within(panel).getByRole('link', { name: 'Open full page' })).toHaveAttribute(
      'href',
      `/orgs/${ORG_ID}/library/attachment/${FILE_ID}`,
    );
  });

  it('goes back to the page it was opened from when closed', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('link', { name: 'Venue contract link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?view=list');
  });

  it('stays in Docket when a panel opened from a shared address is closed', async () => {
    window.history.replaceState(null, '', `/today?resource=${PEEK}`);
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(router.back).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search).toBe('/today');
  });

  it('leaves a new-tab click to the browser', () => {
    render(<Page />);
    const link = screen.getByRole('link', { name: 'Venue contract link' });
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    fireEvent.click(link, { metaKey: true });

    expect(router.push).not.toHaveBeenCalled();
    expect(link).toHaveAttribute('href', `/orgs/${ORG_ID}/library/attachment/${FILE_ID}`);
  });

  it('expands to fullscreen, collapses on first Escape, and closes on second Escape', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('link', { name: 'Venue contract link' }));

    const panel = await screen.findByRole('dialog', { name: 'Venue contract' });
    expect(panel.className).toContain('sm:w-[28rem]');

    const expand = within(panel).getByRole('button', { name: 'Expand panel' });
    expect(expand).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(expand);

    const collapse = within(panel).getByRole('button', { name: 'Collapse panel' });
    expect(collapse).toHaveAttribute('aria-pressed', 'true');
    expect(panel.className).toContain('inset-0');
    expect(panel.className).not.toContain('sm:w-[28rem]');

    fireEvent.keyDown(panel, { key: 'Escape' });

    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: 'Expand panel' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });
    expect(screen.getByRole('dialog', { name: 'Venue contract' })).toBeInTheDocument();

    fireEvent.keyDown(panel, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('ignores an address that names no Library item', () => {
    window.history.replaceState(null, '', '/today?resource=nonsense');
    render(<Page />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
