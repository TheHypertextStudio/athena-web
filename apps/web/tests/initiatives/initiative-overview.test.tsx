import '@testing-library/jest-dom/vitest';

import type { InitiativeDetail } from '@docket/work/initiative-contract';
import { FUNDRAISING_CAMPAIGN_SCREEN, PRODUCT_LAUNCH_SCREEN } from '@docket/work/template-gallery';
import type { WorkScreen } from '@docket/work/work-screen-contract';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InitiativeOverview } from '@/components/initiatives/initiative-overview';
import type * as QueryModule from '@/lib/query';

const mocks = vi.hoisted(() => ({
  screen: undefined as WorkScreen | undefined,
}));

vi.mock('@/lib/query', async (original) => ({
  ...(await original<typeof QueryModule>()),
  useApiQuery: () => ({
    data: { screen: mocks.screen },
    isLoading: false,
  }),
}));

vi.mock('@/components/editor/apply-description-template', () => ({
  TemplateAwareEntityDocument: () => <div data-testid="initiative-document">Document</div>,
}));

vi.mock('@/components/entity-detail/latest-update-summary', () => ({
  LatestUpdateSummary: () => <div data-testid="latest-update">Latest update</div>,
}));

vi.mock('@/components/initiatives/initiative-work-summary', () => ({
  InitiativeWorkSummary: () => <div data-testid="work-summary">Work summary</div>,
}));

vi.mock('@/components/initiatives/kind-screen/readiness-list', () => ({
  ReadinessList: () => <div data-testid="readiness-list">Readiness list</div>,
}));

function makeInitiative(): InitiativeDetail {
  return {
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
    name: 'Spring launch',
    description: 'Overview text',
    targetDate: '2027-03-06T00:00:00.000Z',
    targetDateResolution: null,
    targetDateFiscalYearStartMonth: null,
    goal: { current: 10_000, target: 40_000, currency: 'USD' },
    workTypeId: '01ARZ3NDEKTSV4RRFFQ69G5FB0',
    workTypeVersionId: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
    distribution: { on_track: 0, at_risk: 0, off_track: 0, unset: 0 },
  } as unknown as InitiativeDetail;
}

function renderOverview() {
  render(
    <InitiativeOverview
      orgId="01ARZ3NDEKTSV4RRFFQ69G5FAX"
      initiative={makeInitiative()}
      currentActorId={null}
      canEdit
      nouns={{
        initiative: 'Initiative',
        program: 'Program',
        project: 'Project',
        projects: 'Projects',
      }}
      work={{ items: [], loading: false, failed: false }}
      latestUpdate={{
        updates: [],
        loading: false,
        resolveActor: () => ({ name: 'Maya Chen', kind: 'human' }),
      }}
      patch={vi.fn()}
      onEditDate={vi.fn()}
      onCreateProject={vi.fn()}
    />,
  );
}

beforeEach(() => {
  mocks.screen = undefined;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 12) });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InitiativeOverview', () => {
  it('shows the product launch screen and readiness list instead of the generic summary', () => {
    mocks.screen = PRODUCT_LAUNCH_SCREEN;
    renderOverview();
    expect(screen.getByRole('heading', { name: 'Launch date' })).toBeVisible();
    expect(screen.getByTestId('readiness-list')).toBeVisible();
    expect(screen.queryByTestId('work-summary')).not.toBeInTheDocument();
    expect(screen.getByTestId('initiative-document')).toBeVisible();
    expect(screen.getByTestId('latest-update')).toBeVisible();
  });

  it('shows the fundraising campaign measure and readiness list', () => {
    mocks.screen = FUNDRAISING_CAMPAIGN_SCREEN;
    renderOverview();
    expect(screen.getByRole('heading', { name: 'End date' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Raised' })).toBeVisible();
    expect(screen.getByText('$10,000 of $40,000')).toBeVisible();
    expect(screen.getByTestId('readiness-list')).toBeVisible();
  });

  it('keeps the generic work summary when the template defines no screen', () => {
    mocks.screen = undefined;
    renderOverview();
    expect(screen.getByTestId('work-summary')).toBeVisible();
    expect(screen.queryByTestId('readiness-list')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Launch date' })).not.toBeInTheDocument();
  });
});
