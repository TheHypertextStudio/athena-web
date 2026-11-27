import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { assertDefined } from '@docket/test-utils';
import { TooltipProvider } from '@docket/ui/primitives';

import { PersonDetails } from '@/components/people/person-details';

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/components/people/people-queries', () => ({
  useUpdatePersonDetails: () => ({ isPending: false, mutateAsync: mocks.save }),
}));

const dana = {
  actorId: 'dana',
  title: 'Account manager',
  affiliation: 'Acme Catering',
  contacts: [
    { id: 'c1', kind: 'email' as const, value: 'dana@acme.test', label: 'work' },
    { id: 'c2', kind: 'phone' as const, value: '+1 415 555 0100', label: null },
  ],
};

describe('person details', () => {
  it('shows title, affiliation, and contact links', () => {
    render(<PersonDetails orgId="org" profile={dana} canManage={false} />);
    expect(screen.getByText('Account manager · Acme Catering')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'dana@acme.test' })).toHaveAttribute(
      'href',
      'mailto:dana@acme.test',
    );
    expect(screen.getByRole('link', { name: '+1 415 555 0100' })).toHaveAttribute(
      'href',
      'tel:+1 415 555 0100',
    );
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
  });

  it('renders nothing for a viewer when there is nothing to show', () => {
    const { container } = render(
      <PersonDetails
        orgId="org"
        profile={{ actorId: 'x', title: null, affiliation: null, contacts: [] }}
        canManage={false}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('saves edits as one replacement and drops blank rows', async () => {
    mocks.save.mockResolvedValue({});
    render(
      <TooltipProvider>
        <PersonDetails orgId="org" profile={dana} canManage />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Affiliation' }), {
      target: { value: '  ' },
    });
    const [, removePhone] = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(assertDefined(removePhone));
    fireEvent.click(screen.getByRole('button', { name: 'Add email or phone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalledWith({
        title: 'Account manager',
        affiliation: null,
        contacts: [{ kind: 'email', value: 'dana@acme.test' }],
      });
    });
    expect(await screen.findByRole('button', { name: 'Edit details' })).toBeInTheDocument();
  });
});
