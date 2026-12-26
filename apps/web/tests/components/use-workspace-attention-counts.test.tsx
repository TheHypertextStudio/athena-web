import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useWorkspaceAttentionCounts } from '../../src/components/use-workspace-attention-counts';

const ORG_A = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const ORG_B = '01ARZ3NDEKTSV4RRFFQ69G5FB0';

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      me: {
        notifications: {
          $get: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              items: [
                { organizationId: ORG_A, type: 'mention' },
                { organizationId: ORG_A, type: 'approval_request' },
                { organizationId: ORG_B, type: 'comment' },
                { organizationId: null, type: 'service_announcement' },
              ],
            }),
          }),
        },
      },
      hub: {
        'needs-you': {
          $get: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              items: [
                { organizationId: ORG_A, kind: 'decision' },
                { organizationId: ORG_A, kind: 'question' },
                { organizationId: null, kind: 'decision' },
              ],
              total: 3,
            }),
          }),
        },
      },
    },
  },
}));

interface WrapperProps {
  readonly children: ReactNode;
}

function wrapper({ children }: WrapperProps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useWorkspaceAttentionCounts', () => {
  it('sums unread non-approval notifications and live needs-you items per org without double counting', async () => {
    const { result } = renderHook(() => useWorkspaceAttentionCounts(true), { wrapper });
    await waitFor(() => {
      expect(result.current.get(ORG_A)).toBe(3);
      expect(result.current.get(ORG_B)).toBe(1);
    });
  });

  it('returns an empty map when disabled', () => {
    const { result } = renderHook(() => useWorkspaceAttentionCounts(false), { wrapper });
    expect(result.current.size).toBe(0);
  });
});
