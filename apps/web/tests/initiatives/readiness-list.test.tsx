import '@testing-library/jest-dom/vitest';

import { ActorId, OrganizationId } from '@docket/identity-access/ids';
import { ProjectId, TaskId } from '@docket/work/ids';
import type { InitiativeReadinessOut } from '@docket/work/work-screen-contract';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReadinessList } from '@/components/initiatives/kind-screen/readiness-list';
import type * as QueryModule from '@/lib/query';
import '../support/toaster';

interface MockLinkProps {
  readonly href: string;
  readonly className?: string;
  readonly children: ReactNode;
}

interface MockObjectListRowObject {
  readonly title: string;
}

interface MockObjectListRowProps {
  readonly href: string;
  readonly object: MockObjectListRowObject;
  readonly description?: ReactNode;
}

const mocks = vi.hoisted(() => ({
  data: undefined as InitiativeReadinessOut | undefined,
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('@/lib/query', async (original) => ({
  ...(await original<typeof QueryModule>()),
  useApiQuery: () => ({
    data: mocks.data,
    isError: mocks.isError,
    isLoading: false,
    refetch: mocks.refetch,
  }),
}));

vi.mock('@/components/initiatives/use-connected-work-displays', () => ({
  useConnectedWorkDisplays: () => () => ({
    subjectType: 'project' as const,
    glyph: null,
    colorKey: null,
    customColor: null,
  }),
}));

vi.mock('@/components/docket-link', () => ({
  default: ({ href, className, children }: MockLinkProps) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/objects/object-list-row', () => ({
  ObjectListRow: ({ href, object, description }: MockObjectListRowProps) => (
    <div>
      <a href={href}>{object.title}</a>
      <div>{description}</div>
    </div>
  ),
}));

vi.mock('@/components/entity-display/entity-icon-glyph', () => ({
  EntityIconGlyph: () => null,
}));

beforeEach(() => {
  mocks.data = undefined;
  mocks.isError = false;
  mocks.refetch.mockReset();
});

afterEach(cleanup);

function renderList(canEdit = true) {
  const onCreateProject = vi.fn();
  render(
    <ReadinessList
      orgId="01ARZ3NDEKTSV4RRFFQ69G5FAX"
      initiativeId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
      canEdit={canEdit}
      projectNoun="Project"
      projectPlural="Projects"
      onCreateProject={onCreateProject}
    />,
  );
  return { onCreateProject };
}

describe('ReadinessList', () => {
  it('renders project readiness rows with progress, lead, health, and next task link', () => {
    mocks.data = {
      projects: [
        {
          id: ProjectId.parse('01ARZ3NDEKTSV4RRFFQ69G5FB1'),
          organizationId: OrganizationId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAX'),
          name: 'Go-to-market',
          status: 'in_progress',
          health: 'on_track',
          targetDate: '2027-03-06T00:00:00.000Z',
          targetDateResolution: null,
          targetDateFiscalYearStartMonth: null,
          lead: { actorId: ActorId.parse('01ARZ3NDEKTSV4RRFFQ69G5FC1'), displayName: 'Maya Chen' },
          tasks: { total: 4, completed: 3 },
          nextTask: {
            id: TaskId.parse('01ARZ3NDEKTSV4RRFFQ69G5FD1'),
            title: 'Finalize press note',
            dueDate: '2027-02-20T00:00:00.000Z',
          },
        },
        {
          id: ProjectId.parse('01ARZ3NDEKTSV4RRFFQ69G5FB2'),
          organizationId: OrganizationId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAX'),
          name: 'Scoping',
          status: 'planned',
          health: null,
          targetDate: null,
          targetDateResolution: null,
          targetDateFiscalYearStartMonth: null,
          lead: null,
          tasks: { total: 0, completed: 0 },
          nextTask: null,
        },
      ],
    };

    const { onCreateProject } = renderList(true);
    expect(screen.getByRole('link', { name: 'Go-to-market' })).toHaveAttribute(
      'href',
      '/orgs/01ARZ3NDEKTSV4RRFFQ69G5FAX/projects/01ARZ3NDEKTSV4RRFFQ69G5FB1',
    );
    expect(
      screen.getByRole('progressbar', { name: 'Go-to-market tasks finished' }),
    ).toHaveAttribute('aria-valuenow', '75');
    expect(screen.getByText('3 of 4 tasks')).toBeVisible();
    expect(screen.getByText('Maya Chen')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Finalize press note' })).toHaveAttribute(
      'href',
      '/orgs/01ARZ3NDEKTSV4RRFFQ69G5FAX/tasks/01ARZ3NDEKTSV4RRFFQ69G5FD1',
    );
    expect(screen.getByText('No tasks yet')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(onCreateProject).toHaveBeenCalledOnce();
  });

  it('shows the empty message and hides creation for viewers', () => {
    mocks.data = { projects: [] };
    renderList(false);
    expect(screen.getByText('No projects yet.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
  });

  it('says readiness failed to load and offers a retry', async () => {
    mocks.isError = true;
    renderList(true);
    expect(await screen.findByText('Projects could not load')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
});
