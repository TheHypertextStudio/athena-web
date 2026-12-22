import '@testing-library/jest-dom/vitest';

import { ContextProvider } from '@docket/ui/components';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type JSX, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { permissions } = vi.hoisted(() => ({ permissions: { canManage: true } }));

vi.mock('@/lib/app-location', () => ({ useAppPathname: () => '/today' }));
vi.mock('@/components/create-object/creation-context', () => ({
  useCreationContext: () => ({ permissions }),
}));

import type { ComposerDraftControls } from '@/components/composer/use-composer-draft-persistence';
import type { ComposerText } from '@/components/create-object/composer-text';
import {
  type CreateObjectRequest,
  CreateObjectProvider,
  useCreateObject,
} from '@/components/create-object/create-object-provider';
import { KindPicker } from '@/components/create-object/kind-picker';

import { choosePickerOption } from '../support/pickers';

const EMPTY: ComposerText = { title: '', summary: '', description: '' };
const TYPED: ComposerText = { title: 'Spring gala', summary: '', description: 'Book the hall.' };

const onKeep = vi.fn(() => Promise.resolve());
const onDiscard = vi.fn(() => Promise.resolve());
const drafts: ComposerDraftControls = {
  items: [],
  currentId: 'draft_a',
  saving: 'saved',
  onLoad: vi.fn(),
  onDelete: vi.fn(),
  onKeep,
  onDiscard,
};

interface HostProps {
  readonly opening: CreateObjectRequest;
  readonly text: ComposerText;
  readonly hasKindOnlyWork: boolean;
}

/** Open one request and show what the provider holds after each choice. */
function Host({ opening, text, hasKindOnlyWork }: HostProps): JSX.Element {
  const { request, openCreate } = useCreateObject();
  useEffect(() => {
    openCreate(opening);
  }, [openCreate, opening]);
  return (
    <>
      {request ? (
        <KindPicker
          text={text}
          hasKindOnlyWork={hasKindOnlyWork}
          drafts={drafts}
          disabled={false}
        />
      ) : null}
      <output>{JSON.stringify(request)}</output>
    </>
  );
}

const TASK: CreateObjectRequest = {
  kind: 'task',
  sameWorkspaceCompletion: 'open',
  kindSwitchable: true,
};
const PROJECT: CreateObjectRequest = {
  kind: 'project',
  sameWorkspaceCompletion: 'open',
  kindSwitchable: true,
};

function renderHost(opening = TASK, text = TYPED, hasKindOnlyWork = false): void {
  render(
    <ContextProvider initialContext="org_1">
      <CreateObjectProvider>
        <Host opening={opening} text={text} hasKindOnlyWork={hasKindOnlyWork} />
      </CreateObjectProvider>
    </ContextProvider>,
  );
}

function openRequest(): unknown {
  return JSON.parse(screen.getByRole('status').textContent);
}

function choose(kind: string): void {
  fireEvent.click(screen.getByRole('button', { name: /^Kind of work/ }));
  choosePickerOption(kind);
}

beforeEach(() => {
  permissions.canManage = true;
  onKeep.mockClear();
  onDiscard.mockClear();
});
afterEach(cleanup);

describe('KindPicker', () => {
  it('moves the typed text to the chosen kind and drops the duplicate draft', () => {
    renderHost();
    choose('Project');
    expect(openRequest()).toEqual({
      kind: 'project',
      initialWorkspaceId: 'org_1',
      sameWorkspaceCompletion: 'open',
      kindSwitchable: true,
      initialText: TYPED,
    });
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('opens the next kind empty when nothing was typed', () => {
    renderHost(TASK, EMPTY);
    choose('Initiative');
    expect(openRequest()).toHaveProperty('kind', 'initiative');
    expect(openRequest()).not.toHaveProperty('initialText');
  });

  it('keeps the draft when a summary has no place on a task', () => {
    renderHost(PROJECT, { ...TYPED, summary: 'One night, 200 guests' });
    choose('Task');
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('keeps the draft when it holds work only its kind can store', () => {
    renderHost(PROJECT, TYPED, true);
    choose('Initiative');
    expect(onKeep).toHaveBeenCalledOnce();
  });

  it('offers programs only to people who can create them', () => {
    permissions.canManage = false;
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: /^Kind of work/ }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Task',
      'Project',
      'Initiative',
    ]);
  });

  it('is absent when the launcher asked for one particular kind', () => {
    renderHost({ kind: 'task', sameWorkspaceCompletion: 'stay' });
    expect(screen.queryByRole('button', { name: /^Kind of work/ })).toBeNull();
  });
});
