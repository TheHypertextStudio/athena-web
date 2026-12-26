import '@testing-library/jest-dom/vitest';

import { OrganizationId } from '@docket/identity-access/ids';
import { InitiativeId } from '@docket/work/ids';
import type { InitiativeOverviewOut } from '@docket/work/initiative-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { InitiativeAttentionBand } from '../../../src/components/initiatives/initiative-attention-band';

const ORG_ID = OrganizationId.parse('01ARZ3NDEKTSV4RRFFQ69G5FA0');
const overviewState = vi.hoisted<{ data: InitiativeOverviewOut }>(() => ({
  data: { items: [], attention: [] },
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          initiatives: {
            overview: {
              $get: async () => ({
                ok: true,
                status: 200,
                json: async () => overviewState.data,
              }),
            },
          },
        },
      },
    },
  },
}));

function renderBand(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <InitiativeAttentionBand orgId={ORG_ID} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  overviewState.data = { items: [], attention: [] };
});

describe('InitiativeAttentionBand', () => {
  it('renders nothing when no Initiatives need attention', async () => {
    overviewState.data = { items: [], attention: [] };
    renderBand();
    await Promise.resolve();
    expect(screen.queryByRole('region', { name: 'Needs your attention' })).not.toBeInTheDocument();
  });

  it('renders at most four server-ranked attention items linking to each Initiative', async () => {
    const severities = ['off_track', 'at_risk', 'stale', 'stale', 'stale'] as const;
    overviewState.data = {
      items: [],
      attention: severities.slice(0, 4).map((severity, index) => ({
        initiativeId: InitiativeId.parse(`01ARZ3NDEKTSV4RRFFQ69G5FE${String(index)}`),
        organizationId: ORG_ID,
        organizationName: 'Acme',
        parentInitiativeId: null,
        parentInitiativeName: index === 0 ? 'Platform' : null,
        title: `Initiative ${String(index + 1)}`,
        excerpt: `Summary ${String(index + 1)}`,
        severity,
        action: severity === 'stale' ? 'update' : 'open',
        lastUpdateAt: null,
      })),
    };
    renderBand();
    const region = await screen.findByRole('region', { name: 'Needs your attention' });
    expect(region).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(4);
    expect(screen.getByText('Off track')).toBeInTheDocument();
    expect(screen.getByText('At risk')).toBeInTheDocument();
    expect(screen.getAllByText('Update overdue')).toHaveLength(2);
    expect(screen.getAllByRole('link')[0]).toHaveAttribute(
      'href',
      `/orgs/${ORG_ID}/initiatives/01ARZ3NDEKTSV4RRFFQ69G5FE0`,
    );
  });
});
