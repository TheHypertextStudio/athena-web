import '@testing-library/jest-dom/vitest';

import { OrganizationId } from '@docket/identity-access/ids';
import { type OrgSummary } from '../../src/lib/contracts/organization';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CalendarComparisonControls } from '../../src/app/(app)/calendar/calendar-comparison-controls';
import { assertDefined } from '@docket/test-utils';
import { chooseEntity, choosePickerOption } from '../support/pickers';

const WORKSPACES: readonly OrgSummary[] = [
  {
    id: OrganizationId.parse('01BX5ZZKBKACTAV9WEVGEMMVRZ'),
    name: 'Studio',
    slug: 'studio',
    isPersonal: false,
  },
];

const MEMBERS = [
  { actorId: 'actor-1', displayName: 'Ada Lovelace' },
  { actorId: 'actor-2', displayName: 'Grace Hopper' },
] as const;

afterEach(() => {
  cleanup();
});

/** Render the People control and open its popover. */
async function openPopover(
  overrides: Partial<Parameters<typeof CalendarComparisonControls>[0]> = {},
): Promise<{
  readonly onWorkspaceChange: ReturnType<typeof vi.fn>;
  readonly onActorChange: ReturnType<typeof vi.fn>;
}> {
  const onWorkspaceChange = vi.fn();
  const onActorChange = vi.fn();
  const user = userEvent.setup();
  render(
    <CalendarComparisonControls
      workspaces={WORKSPACES}
      workspaceId={assertDefined(WORKSPACES[0]).id}
      members={MEMBERS}
      selectedActorIds={['actor-1']}
      membersPending={false}
      onWorkspaceChange={onWorkspaceChange}
      onActorChange={onActorChange}
      {...overrides}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'People' }));
  await screen.findByRole('dialog', { name: 'People' });
  return { onWorkspaceChange, onActorChange };
}

describe('CalendarComparisonControls', () => {
  it('costs the toolbar one control and nothing until opened', () => {
    render(
      <CalendarComparisonControls
        workspaces={WORKSPACES}
        workspaceId={assertDefined(WORKSPACES[0]).id}
        members={MEMBERS}
        selectedActorIds={[]}
        membersPending={false}
        onWorkspaceChange={vi.fn()}
        onActorChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'People' });
    // Shared row geometry: a 40px floor at 320px, a 44px touch target at the phone step, and a
    // compact labelled control once the row is wide enough.
    expect(trigger).toHaveClass(
      'min-h-10',
      'min-w-10',
      '@min-[22rem]:min-h-11',
      '@2xl:min-h-8',
      '@2xl:shrink-0',
    );
    expect(screen.queryByRole('combobox', { name: 'Workspace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('changes the compared workspace from an MD3-tokenized control', async () => {
    const { onWorkspaceChange } = await openPopover();

    const workspace = screen.getByRole('combobox', { name: 'Workspace' });
    // What this guards is provenance: the control is drawn by the shared field rather
    // than by the hand-rolled `bg-surface` + shadow pair that put two token systems in one view.
    //
    // So it asserts `fieldSurface`'s variant-agnostic base, not a particular treatment. Naming the
    // treatment coupled this to the field's looks, and it broke on every visual change to a
    // primitive it is not the test for.
    expect(workspace).toHaveClass('w-full', 'min-w-0', 'border', 'rounded-md');
    expect(workspace.className.split(/\s+/)).not.toContain('bg-surface');
    expect(workspace.className).not.toContain('shadow');

    chooseEntity(workspace, assertDefined(WORKSPACES[0]).id);
    expect(onWorkspaceChange).toHaveBeenCalledWith(assertDefined(WORKSPACES[0]).id);
  });

  it('gives each person an inline identity glyph and an honest selected state', async () => {
    await openPopover();

    const ada = screen.getByRole('option', { name: 'Ada Lovelace' });
    const grace = screen.getByRole('option', { name: 'Grace Hopper' });
    expect(ada).toHaveAttribute('aria-selected', 'true');
    expect(grace).toHaveAttribute('aria-selected', 'false');
    // The avatar is decoration beside the name, never part of the row's accessible name.
    expect(ada).toHaveTextContent('AL');
    expect(ada.className).not.toContain('border');
  });

  it('toggles a person off and on', async () => {
    const { onActorChange } = await openPopover();

    choosePickerOption('Ada Lovelace');
    choosePickerOption('Grace Hopper');

    expect(onActorChange).toHaveBeenNthCalledWith(1, 'actor-1', false);
    expect(onActorChange).toHaveBeenNthCalledWith(2, 'actor-2', true);
  });

  it('finds a person by typing part of their name', async () => {
    await openPopover();

    fireEvent.change(screen.getByPlaceholderText('Find a person…'), { target: { value: 'hop' } });

    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Grace Hopper' })).toBeInTheDocument();
  });

  it('renders a named empty state when no people are available', async () => {
    await openPopover({ members: [] });

    expect(screen.getByRole('status')).toHaveTextContent('No people available.');
  });

  it('keeps the sharing explainer with the control it explains', async () => {
    await openPopover();

    expect(
      screen.getByText(/Details appear only from layers each person shared with this workspace/),
    ).toBeInTheDocument();
  });
});
