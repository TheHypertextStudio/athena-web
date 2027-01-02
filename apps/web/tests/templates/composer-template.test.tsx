import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useComposerTemplate } from '@/components/composer/use-template-contribution';

const publication = {
  id: 'event',
  targetType: 'task',
  scope: 'organization',
  offeredTeamIds: [],
  latestVersion: { id: 'v1' },
  definition: {
    name: 'Event',
    defaultStatusKey: 'doing',
    payload: { targetType: 'task', description: 'Outline', priority: 'low', labelIds: ['B'] },
  },
};
vi.mock('@/components/templates/work-template-queries', () => ({
  workTemplatesDef: () => ({ queryKey: ['definitions'] }),
}));
vi.mock('@/components/statuses/queries', () => ({
  statusSetsDef: () => ({ queryKey: ['statuses'] }),
}));
vi.mock('@/lib/query', () => ({
  useApiQuery: (options: QueryOptions) => ({
    isSuccess: true,
    data: {
      items: options.queryKey.includes('definitions')
        ? [publication]
        : [
            {
              entityType: 'task',
              teamId: null,
              statuses: [
                { key: 'todo', name: 'To do', isDefault: true },
                { key: 'doing', name: 'Doing', isDefault: false },
              ],
            },
          ],
    },
  }),
}));
vi.mock('@/components/composer/work-template-picker', () => ({
  WorkTemplatePicker: ({ onSelect }: PickerProps) => (
    <button
      onClick={() => {
        onSelect(publication, 'doing');
      }}
    >
      Choose Event
    </button>
  ),
}));
interface QueryOptions {
  queryKey: unknown[];
}
interface PickerProps {
  onSelect: (value: unknown, status: string) => void;
}
interface ComposerProps {
  openWith?: string | null;
}

function Composer({ openWith = null }: ComposerProps): React.JSX.Element {
  const [draft, setDraft] = useState({
    title: 'My title',
    description: 'My notes',
    priority: 'high',
    labelIds: ['A'],
    state: 'todo',
    dueDate: '2026-10-20',
  });
  const picker = useComposerTemplate({
    kind: 'task',
    orgId: 'org',
    open: true,
    destinationReady: true,
    hosted: false,
    contextualDefaultsApply: true,
    defaultTemplateId: openWith,
    resumeDraftId: null,
    teamId: null,
    creating: false,
    onOpenChange: vi.fn(),
    updateDraft: (recipe) => {
      setDraft((current) => ({ ...current, ...recipe(current) }));
    },
    patch: (payload) => payload,
    rule: { document: 'description', labels: ['title'] },
  });
  return (
    <>
      {picker}
      <output>{JSON.stringify(draft)}</output>
    </>
  );
}

describe('template field ownership during creation', () => {
  it('keeps authored properties and dates when only identity is selected', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose Event' }));
    expect(screen.getByRole('status', { hidden: true })).toHaveTextContent('My notes');
    fireEvent.click(screen.getByRole('button', { name: 'Keep current fields' }));
    expect(screen.getByRole('status')).toHaveTextContent('"priority":"high"');
    expect(screen.getByRole('status')).toHaveTextContent('"labelIds":["A"]');
    expect(screen.getByRole('status')).toHaveTextContent('"state":"todo"');
    expect(screen.getByRole('status')).toHaveTextContent('"workTypeId":"event"');
  });
  it('applies fields only after confirmation, appending prose and preserving dates', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose Event' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply starting fields' }));
    expect(screen.getByRole('status')).toHaveTextContent('My notes\\n\\nOutline');
    expect(screen.getByRole('status')).toHaveTextContent('"priority":"low"');
    expect(screen.getByRole('status')).toHaveTextContent('"labelIds":["B"]');
    expect(screen.getByRole('status')).toHaveTextContent('"state":"doing"');
    expect(screen.getByRole('status')).toHaveTextContent('2026-10-20');
  });
  it('applies the template a command asked for without asking', () => {
    render(<Composer openWith="event" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('"state":"doing"');
    expect(screen.getByRole('status')).toHaveTextContent('"workTypeId":"event"');
  });
});
