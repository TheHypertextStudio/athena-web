import '@testing-library/jest-dom/vitest';

import { ContextProvider } from '@docket/ui/components';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { orgState } = vi.hoisted(() => ({
  orgState: { orgs: [{ id: 'org_1', name: 'Alpha' }] as readonly object[] },
}));

vi.mock('@/lib/app-location', () => ({ useAppPathname: () => '/today' }));
vi.mock('@/components/active-org', () => ({ useActiveOrg: () => orgState }));

import {
  CreateObjectProvider,
  useCreateObject,
} from '@/components/create-object/create-object-provider';
import { createShortcutLabel } from '@/components/create-object/create-shortcut';
import { useCreateShortcut } from '@/components/create-object/use-create-shortcut';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

/** Pretend the page runs on one platform, in a tab or in its own installed window. */
function setWindow(userAgent: string, installed = false): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  vi.stubGlobal('matchMedia', () => ({ matches: installed }));
}

interface PageProps {
  readonly dialog?: boolean;
}

/** A page with the shortcut armed, one text field, and an optional open dialog. */
function Page({ dialog = false }: PageProps): JSX.Element {
  useCreateShortcut();
  const { request } = useCreateObject();
  return (
    <>
      <button type="button">Row</button>
      <input aria-label="Filter" />
      <div role="textbox" aria-label="Description" contentEditable suppressContentEditableWarning />
      {dialog ? <div role="dialog" data-state="open" /> : null}
      <output>{request?.kind ?? 'closed'}</output>
    </>
  );
}

function renderPage(dialog = false): void {
  render(
    <ContextProvider initialContext="org_1">
      <CreateObjectProvider>
        <Page dialog={dialog} />
      </CreateObjectProvider>
    </ContextProvider>,
  );
}

const openKind = (): string | null => screen.getByRole('status').textContent;

beforeEach(() => {
  orgState.orgs = [{ id: 'org_1', name: 'Alpha' }];
  setWindow(WINDOWS);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('create shortcut', () => {
  it('opens a task composer on C', () => {
    renderPage();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Row' }), { key: 'c' });
    expect(openKind()).toBe('task');
  });

  it.each(['Filter', 'Description'])('leaves C to the %s field', (label) => {
    renderPage();
    fireEvent.keyDown(screen.getByRole('textbox', { name: label }), { key: 'c' });
    expect(openKind()).toBe('closed');
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }])(
    'leaves C with a modifier alone: %o',
    (modifier) => {
      renderPage();
      const untouched = fireEvent.keyDown(document.body, { key: 'c', ...modifier });
      expect(untouched).toBe(true);
      expect(openKind()).toBe('closed');
    },
  );

  it.each([
    { platform: 'Windows', userAgent: WINDOWS, chord: { ctrlKey: true } },
    { platform: 'macOS', userAgent: MAC, chord: { metaKey: true } },
  ])('opens on the $platform new chord, even from a text field', ({ userAgent, chord }) => {
    setWindow(userAgent, true);
    renderPage();
    const untouched = fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter' }), {
      key: 'n',
      ...chord,
    });
    expect(untouched).toBe(false);
    expect(openKind()).toBe('task');
  });

  it('leaves Ctrl+N to text fields on macOS, where it moves the caret', () => {
    setWindow(MAC, true);
    renderPage();
    expect(fireEvent.keyDown(document.body, { key: 'n', ctrlKey: true })).toBe(true);
    expect(openKind()).toBe('closed');
  });

  it('stays closed under an open dialog but still claims the chord', () => {
    setWindow(WINDOWS, true);
    renderPage(true);
    expect(fireEvent.keyDown(document.body, { key: 'c' })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'n', ctrlKey: true })).toBe(false);
    expect(openKind()).toBe('closed');
  });

  it('yields to a surface that already handled the key', () => {
    renderPage();
    const row = screen.getByRole('button', { name: 'Row' });
    row.addEventListener('keydown', (event) => {
      event.preventDefault();
    });
    fireEvent.keyDown(row, { key: 'c' });
    expect(openKind()).toBe('closed');
  });

  it('does nothing without a workspace to create in', () => {
    orgState.orgs = [];
    renderPage();
    fireEvent.keyDown(document.body, { key: 'c' });
    expect(openKind()).toBe('closed');
  });
});

describe('createShortcutLabel', () => {
  it.each([
    [WINDOWS, false, 'C'],
    [MAC, false, 'C'],
    [WINDOWS, true, 'Ctrl N'],
    [MAC, true, '⌘N'],
  ])('names the key that works in this window', (userAgent, installed, label) => {
    setWindow(userAgent, installed);
    expect(createShortcutLabel()).toBe(label);
  });

  it('can be asked for while the page renders on the server', () => {
    vi.stubGlobal('window', undefined);
    const label = createShortcutLabel();
    vi.unstubAllGlobals();
    expect(label).toBe('C');
  });
});
