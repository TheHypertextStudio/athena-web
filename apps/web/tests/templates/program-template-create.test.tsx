import { fireEvent, render, screen } from '@testing-library/react';
import { findAndChooseOption } from '../support/pickers';
import { describe, expect, it, vi } from 'vitest';
import { ProgramTemplateCreate } from '@/components/programs/program-template-create';
const mocks = vi.hoisted(() => ({ openCreate: vi.fn() }));
vi.mock('@/components/create-object/create-object-provider', () => ({
  useCreateObject: () => ({ openCreate: mocks.openCreate }),
}));
vi.mock('@/components/templates/work-template-queries', () => ({ workTemplatesDef: () => ({}) }));
vi.mock('@/lib/query', () => ({
  useApiQuery: () => ({
    data: {
      items: [
        { id: 'event', isBase: false, definition: { name: 'Event' }, offeredTeamIds: [] },
        {
          id: 'other-team',
          isBase: false,
          definition: { name: 'Restricted' },
          offeredTeamIds: ['other'],
        },
        { id: 'base', isBase: true, definition: { name: 'Blank project' }, offeredTeamIds: [] },
      ],
    },
    isPending: false,
    isError: false,
  }),
}));
describe('Program template creation', () => {
  it('opens the ordinary project composer with a selected publication and containing Program', async () => {
    render(<ProgramTemplateCreate orgId="org" programId="program" onCreated={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create from template' }));
    expect(
      screen.queryByRole('option', { name: /Restricted|Blank project/ }),
    ).not.toBeInTheDocument();
    await findAndChooseOption('Event');
    expect(mocks.openCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'project',
        initialWorkspaceId: 'org',
        defaultProgramId: 'program',
        defaultTemplateId: 'event',
        sameWorkspaceCompletion: 'stay',
      }),
    );
  });
});
