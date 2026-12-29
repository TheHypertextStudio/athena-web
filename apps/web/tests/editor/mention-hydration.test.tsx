import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';

import MentionHydrationProvider, {
  mentionCardFromExternalChoice,
  useMentionCard,
  useRegisterMention,
  useSeedMentionCard,
  type ExternalMentionItem,
} from '@/components/mentions/mention-hydration';
import type { MentionHydrateOut } from '@/lib/contracts/mention';

const hydratePost = vi.fn<() => Promise<Response>>();

vi.mock('@/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          mentions: {
            hydrate: {
              $post: () => hydratePost(),
            },
          },
        },
      },
    },
  },
}));

const ORG_ID = '01KY2ZK3JXKTE6RENXVVJN2Y19';
const DOC_URL = 'https://docs.google.com/document/d/seeded123/edit';
const PICKER_ITEM: ExternalMentionItem = {
  origin: 'external',
  id: `external:${DOC_URL}`,
  ref: { kind: 'external', url: DOC_URL },
  provider: 'google_drive',
  resourceType: 'document',
  title: 'Picker Title',
  subtitle: 'Willie',
  url: DOC_URL,
  iconUrl: 'https://example.com/icon.png',
  modifiedAt: '2026-08-01T12:00:00.000Z',
  score: 1,
};

function Probe(): React.JSX.Element {
  const register = useRegisterMention();
  const seed = useSeedMentionCard();
  const { card } = useMentionCard(PICKER_ITEM.ref);

  useEffect(() => {
    register(PICKER_ITEM.ref);
  }, [register]);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          seed(PICKER_ITEM.ref, mentionCardFromExternalChoice(PICKER_ITEM, ORG_ID));
        }}
      >
        Seed
      </button>
      <span data-testid="title">
        {card?.kind === 'external' ? (card.resource.title ?? 'none') : 'none'}
      </span>
    </div>
  );
}

describe('MentionHydrationProvider optimistic seeding', () => {
  it('shows seeded picker metadata before save and upgrades once server returns ok', async () => {
    const pendingPayload: MentionHydrateOut = {
      items: [
        {
          kind: 'external',
          url: DOC_URL,
          resource: {
            ...mentionCardFromExternalChoice(PICKER_ITEM, ORG_ID).resource,
            title: null,
            unfurlStatus: 'pending',
          },
        },
      ],
    };
    hydratePost.mockResolvedValueOnce(
      new Response(JSON.stringify(pendingPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MentionHydrationProvider orgId={ORG_ID}>
          <Probe />
        </MentionHydrationProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Seed' }));
    await waitFor(() => {
      expect(hydratePost).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('title')).toHaveTextContent('Picker Title');

    const okPayload: MentionHydrateOut = {
      items: [
        {
          kind: 'external',
          url: DOC_URL,
          resource: {
            ...mentionCardFromExternalChoice(PICKER_ITEM, ORG_ID).resource,
            title: 'Server Resolved Title',
            unfurlStatus: 'ok',
          },
        },
      ],
    };
    hydratePost.mockResolvedValueOnce(
      new Response(JSON.stringify(okPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await client.invalidateQueries();
    await waitFor(() => {
      expect(screen.getByTestId('title')).toHaveTextContent('Server Resolved Title');
    });
  });
});
