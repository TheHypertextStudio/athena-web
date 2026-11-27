import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { InviteEmailMatch } from '@/components/people/invite-email-match';

const mocks = vi.hoisted(() => ({ matches: [] as unknown[] }));
vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: (value: string) => value }));
vi.mock('@/components/people/people-queries', () => ({ contactMatchesQuery: () => ({}) }));
vi.mock('@/lib/query', () => ({
  useApiQuery: ({ enabled }: { enabled: boolean }) => ({
    data: enabled ? { matches: mocks.matches } : undefined,
  }),
}));

const sam = {
  actorId: 'sam',
  displayName: 'Sam Volunteer',
  hasAccount: false,
  kind: 'email',
  value: 'sam@example.test',
};

describe('invite email match', () => {
  it('offers the accountless person who already has the address', () => {
    mocks.matches = [
      { ...sam, actorId: 'member', displayName: 'Sam Member', hasAccount: true },
      sam,
    ];
    const onSelect = vi.fn();
    render(
      <InviteEmailMatch
        orgId="org"
        email="sam@example.test"
        selectedActorId=""
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Invite Sam Volunteer' }));
    expect(onSelect).toHaveBeenCalledWith('sam');
    expect(screen.queryByText(/Sam Member/)).not.toBeInTheDocument();
  });

  it('stays quiet for a half-typed address or once the person is chosen', () => {
    mocks.matches = [sam];
    const { rerender, container } = render(
      <InviteEmailMatch orgId="org" email="sam@exa" selectedActorId="" onSelect={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <InviteEmailMatch
        orgId="org"
        email="sam@example.test"
        selectedActorId="sam"
        onSelect={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
