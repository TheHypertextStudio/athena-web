import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import WorkGraphPage from '@/components/work-graph/work-graph-page';

import { GRAPH, id, ORG } from '@docket/work-graph/testing';

const { graphGet, initiativePut, taskGet, setState, post, remove, push, search } = vi.hoisted(
  () => ({
    graphGet: vi.fn(),
    initiativePut: vi.fn(),
    taskGet: vi.fn(),
    setState: vi.fn(),
    post: vi.fn(),
    remove: vi.fn(),
    push: vi.fn(),
    search: { value: '' },
  }),
);

vi.mock('@/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          'work-graph': {
            $get: graphGet,
            projects: { ':projectId': { 'main-initiative': { $put: initiativePut } } },
          },
          tasks: {
            ':id': {
              'aggregate-detail': { $get: taskGet },
              state: { $post: setState },
              dependencies: { $post: post, ':depId': { $delete: remove } },
            },
          },
        },
      },
    },
  },
}));
vi.mock('@/lib/app-location', async (load) => ({
  ...(await load<object>()),
  useAppSearchParams: () => new URLSearchParams(search.value),
  useAppPathname: () => `/orgs/${ORG}/graph`,
}));
vi.mock('@/lib/interactions/navigation', async (load) => ({
  ...(await load<object>()),
  useAppRouter: () => ({ push, replace: push }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/org-collection-pages', async (load) => ({
  ...(await load<object>()),
  fetchAllAgents: async () => ok({ items: [] }),
  fetchAllTeams: async () => ok({ items: [] }),
  fetchAllLabels: async () => ok({ items: [] }),
}));
vi.mock('@/lib/use-org-membership', async (load) => ({
  ...(await load<object>()),
  useOrgMembership: () => ({ members: [], roles: [] }),
}));
vi.mock('@/lib/use-org-capability', () => ({ useOrgCapability: () => true }));

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

/** Tells every observer of the page's size to measure again. */
const measureAgain = new Set<() => void>();

/** Give the page a size, which jsdom does not do, and tell its observers at once. */
function sizeOfPage(width: number, height: number): void {
  measureAgain.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly changed: ResizeObserverCallback) {}
      observe(target: Element): void {
        const measure = (): void => {
          const contentRect = target.getBoundingClientRect();
          this.changed([{ target, contentRect } as ResizeObserverEntry], this);
        };
        measureAgain.add(measure);
        measure();
      }
      unobserve(): void {
        return undefined;
      }
      disconnect(): void {
        return undefined;
      }
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width, height }),
  );
}

/** Change the page's size after it opened, as closing the calendar beside it does. */
function resizePage(width: number, height: number): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width, height }),
  );
  act(() => {
    for (const measure of measureAgain) measure();
  });
}

function open(query = '') {
  search.value = query;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WorkGraphPage orgId={ORG} />
    </QueryClientProvider>,
  );
}

/** The selected Task as its page reads it. */
const detail = (description: string | null) =>
  ok({
    capabilities: { comment: true, contribute: true, assign: true, manage: true },
    defaultView: {
      task: {
        id: id('T', 1),
        organizationId: ORG,
        teamId: id('M', 1),
        title: 'Publish the app',
        state: 'todo',
        priority: 'none',
        projectId: null,
        description,
        labels: [],
      },
    },
    references: {
      workflowStates: [
        { key: 'todo', name: 'Todo', type: 'unstarted' },
        { key: 'done', name: 'Done', type: 'completed' },
      ],
    },
    viewer: { actorId: id('A', 1) },
  });

const item = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`, 'u') });

/** Press a button that has to be there. */
function clickFirst(found: Element | null | undefined): void {
  if (!found) throw new Error('There is nothing to click');
  fireEvent.click(found);
}
const section = (name: string) => screen.findByRole('region', { name });

beforeEach(() => {
  graphGet.mockResolvedValue(ok(GRAPH));
  taskGet.mockResolvedValue(detail(null));
  setState.mockResolvedValue(ok({ state: 'done' }));
  post.mockResolvedValue(ok({}));
  remove.mockResolvedValue(ok({}));
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  Element.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** Take a blocker away, in the same list that adds one. */
async function unchoose(title: string): Promise<void> {
  clickFirst(await screen.findByRole('button', { name: 'Change what blocks this' }));
  expect(
    await screen.findByRole('option', { name: new RegExp(title, 'u'), selected: true }),
  ).toBeVisible();
  fireEvent.click(screen.getByText(title, { selector: '[role=option] *' }));
}

describe('the work graph on a computer', () => {
  beforeEach(() => {
    sizeOfPage(1200, 800);
  });

  it('says what blocks a Task, and what it blocks', async () => {
    open();
    fireEvent.click(await item('Publish the app'));

    expect(await section('Blocked by')).toHaveTextContent('Sign the release');
    expect(await section('Blocks')).toHaveTextContent('Open the website');
    expect(screen.getByRole('link', { name: 'Open task' })).toHaveAttribute(
      'href',
      `/orgs/${ORG}/tasks/${id('T', 2)}`,
    );
  });

  it('frees a Task as soon as its last blocker is removed', async () => {
    remove.mockReturnValue(new Promise(() => undefined));
    open();
    fireEvent.click(await item('Publish the app'));
    await unchoose('Sign the release');

    await waitFor(async () => {
      expect(await section('Blocked by')).not.toHaveTextContent('Sign the release');
    });
    expect(remove).toHaveBeenCalledWith({
      param: { orgId: ORG, id: id('T', 2), depId: id('T', 1) },
    });
  });

  it('adds a blocker found by searching, and never offers one that makes a loop', async () => {
    post.mockReturnValue(new Promise(() => undefined));
    open();
    fireEvent.click(await item('Publish the app'));
    clickFirst(within(await section('Blocked by')).getAllByRole('button')[0]);

    expect(await screen.findByRole('option', { name: /Choose a headline/u })).toBeVisible();
    // The website already waits for this Task.
    expect(screen.queryByRole('option', { name: /Open the website/u })).toBeNull();
    fireEvent.click(screen.getByText('Choose a headline', { selector: '[role=option] *' }));

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith({
        param: { orgId: ORG, id: id('T', 2) },
        json: { blockingTaskId: id('T', 5) },
      });
    });
    expect(await section('Blocked by')).toHaveTextContent('Choose a headline');
  });

  it('puts a dependency back when the server refuses the change', async () => {
    remove.mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
    open();
    fireEvent.click(await item('Publish the app'));
    await unchoose('Sign the release');

    await waitFor(() => {
      expect(remove).toHaveBeenCalled();
    });
    await waitFor(async () => {
      expect(await section('Blocked by')).toHaveTextContent('Sign the release');
    });
  });

  it('opens on what a link asks for', async () => {
    open(`projectId=${id('P', 2)}`);

    expect(await item('Choose a headline')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Sign the release/u })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to project' })).toHaveAttribute(
      'href',
      `/orgs/${ORG}/projects/${id('P', 2)}`,
    );
  });

  it('lists what a Project waits for and what can be started in it', async () => {
    open(`initiativeId=${id('N', 1)}`);
    fireEvent.click(await item('Website'));

    expect(await section('Blocked by')).toHaveTextContent('App');
    expect(await section('Not blocked')).toHaveTextContent('Choose a headline');
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      `/orgs/${ORG}/projects/${id('P', 2)}`,
    );
  });

  it('moves a Project under the initiative a person chooses for it', async () => {
    initiativePut.mockReturnValue(new Promise(() => undefined));
    const [first] = GRAPH.initiatives;
    graphGet.mockResolvedValue(
      ok({
        ...GRAPH,
        initiatives: [...GRAPH.initiatives, { ...first, id: id('N', 9), name: 'Growth' }],
        projects: GRAPH.projects.map((project) =>
          project.id === id('P', 2)
            ? { ...project, initiativeIds: [id('N', 1), id('N', 9)] }
            : project,
        ),
      }),
    );
    open();
    fireEvent.click(await item('Website'));
    clickFirst(
      await screen.findByRole('button', { name: 'Change which initiative shows this project' }),
    );
    fireEvent.click(await screen.findByText('Growth', { selector: '[role=option] *' }));

    await waitFor(() => {
      expect(initiativePut).toHaveBeenCalledWith({
        param: { orgId: ORG, projectId: id('P', 2) },
        json: { initiativeId: id('N', 9) },
      });
    });
    expect(await section('Shown in')).toHaveTextContent('Growth');
  });

  it('keeps the search and the zoom level in the link', async () => {
    open('q=headline&zoom=details');

    expect(await item('Choose a headline')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Sign the release/u })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Details' })).toBeChecked();
  });

  it('uses new space until the person moves the graph, and then leaves it where they put it', async () => {
    open();
    const place = async () => (await item('Publish the app')).getAttribute('style');
    const before = await place();
    resizePage(1600, 900);
    await waitFor(async () => {
      expect(await place()).not.toBe(before);
    });

    fireEvent.keyDown(screen.getByTestId('work-graph'), { key: 'ArrowRight' });
    const moved = await place();
    resizePage(1650, 900);
    expect(await place()).toBe(moved);
  });

  it('works from the keyboard', async () => {
    open();
    fireEvent.click(await item('Publish the app'));
    await section('Blocked by');
    const graph = screen.getByTestId('work-graph');
    const place = () => screen.getByRole('button', { name: /^Publish the app/u }).style.transform;
    const before = place();
    fireEvent.keyDown(graph, { key: 'ArrowRight' });
    expect(place()).not.toBe(before);
    fireEvent.keyDown(graph, { key: '-' });
    fireEvent.keyDown(graph, { key: 'Escape' });

    // The panel stays for a moment to slide away, and cannot be reached while it does.
    expect(screen.getByLabelText('Details', { selector: '[inert]' })).toBeInTheDocument();
  });

  it('zooms into what is picked, and further when a Task is picked again', async () => {
    open(`initiativeId=${id('N', 1)}`);
    fireEvent.click(await item('App'));
    expect(screen.getByRole('radio', { name: 'Tasks' })).toBeChecked();
    fireEvent.click(await item('Publish the app'));
    expect(screen.getByRole('radio', { name: 'Tasks' })).toBeChecked();
    fireEvent.click(await item('Publish the app'));
    expect(screen.getByRole('radio', { name: 'Details' })).toBeChecked();
  });

  it('says what is set on a Task, and how its description starts', async () => {
    taskGet.mockResolvedValue(detail('## Goal\n\nPut it in **both** stores.'));
    open();
    fireEvent.click(await item('Publish the app'));

    const details = screen.getByRole('complementary', { name: 'Details' });
    expect(await within(details).findByText(/in/u, { selector: 'p' })).toHaveTextContent(
      'Goal Put it in both stores.',
    );
    expect(await within(details).findByRole('button', { name: /^Status/u })).toBeEnabled();
    for (const label of ['Priority', 'Assignee', 'Due'])
      expect(within(details).getByText(label)).toBeInTheDocument();
    // The list of what it blocks is right there, so the count would only repeat it.
    expect(details).not.toHaveTextContent('Blocks 1 task');
  });

  it('changes the status of a Task where it is read', async () => {
    open();
    fireEvent.click(await item('Publish the app'));
    const status = await screen.findByRole('button', { name: /^Status/u });
    fireEvent.keyDown(status, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Done/u }));
    await waitFor(() => {
      expect(setState).toHaveBeenCalledWith(expect.objectContaining({ json: { state: 'done' } }));
    });
  });

  it('jumps to a zoom level by name', async () => {
    open();
    await item('Publish the app');
    fireEvent.click(screen.getByRole('radio', { name: 'Details' }));

    expect(screen.getByRole('radio', { name: 'Details' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(screen.getByRole('radio', { name: 'Tasks' })).toBeChecked();
  });

  it('offers a way out when nothing matches', async () => {
    graphGet.mockResolvedValue(
      ok({ ...GRAPH, tasks: [], projects: [], initiatives: [], dependencies: [] }),
    );
    open();

    expect(await screen.findByText('No open work here')).toBeVisible();
  });

  it('says so when the graph cannot be loaded', async () => {
    graphGet.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    open();

    expect(await screen.findByText('Couldn’t load the graph')).toBeVisible();
  });
});

describe('the work graph on a phone', () => {
  beforeEach(() => {
    sizeOfPage(390, 780);
  });

  it('opens a small graph on its Tasks, in dependency order', async () => {
    open();
    await item('Sign the release');
    const titles = [...document.querySelectorAll('[data-graph-item]')].map(
      (row) => row.textContent,
    );

    expect(titles[0]).toContain('Sign the release');
    expect(titles[1]).toContain('Publish the app');
    expect(titles[2]).toContain('Write the release notes');
  });

  it('names blockers that are in another Project, which no line can show', async () => {
    open();

    expect(await item('Open the website')).toHaveTextContent('Blocked by Publish the app');
    expect(await item('Publish the app')).not.toHaveTextContent('Blocked by');
  });

  it('zooms out to Projects, and into one of them', async () => {
    open();
    await item('Sign the release');
    fireEvent.click(screen.getByRole('radio', { name: 'Projects' }));
    expect(screen.queryByRole('button', { name: /^Sign the release/u })).toBeNull();

    clickFirst(document.querySelector(`[data-graph-item="project:${id('P', 2)}"]`));
    expect(await item('Choose a headline')).toBeVisible();
  });

  it('opens the same details as a computer does', async () => {
    open();
    fireEvent.click(await item('Publish the app'));

    expect(await section('Blocked by')).toHaveTextContent('Sign the release');
    fireEvent.click(screen.getByRole('button', { name: 'Show only related' }));
    expect(push).toHaveBeenCalled();
  });
});
