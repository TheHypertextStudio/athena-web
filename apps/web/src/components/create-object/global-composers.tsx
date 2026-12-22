'use client';

/** The create dialogs every signed-in page can open. */
import type { JSX } from 'react';

import { GlobalInitiativeComposer } from '@/components/initiatives/create-initiative';
import { GlobalProgramComposer } from '@/components/programs/create-program';
import { GlobalProjectComposer } from '@/components/projects/create-project';
import { GlobalTaskComposer } from '@/components/tasks/create-task';
import { GlobalTeamComposer } from '@/components/teams/create-team';

import { CreationDestinationProvider } from './create-object-provider';
import { useCreateShortcut } from './use-create-shortcut';

/**
 * Mount one composer per kind of work, sharing the destination someone last chose, and the
 * shortcut that opens them.
 */
export function GlobalComposers(): JSX.Element {
  useCreateShortcut();
  return (
    <CreationDestinationProvider>
      <GlobalTaskComposer />
      <GlobalProjectComposer />
      <GlobalInitiativeComposer />
      <GlobalProgramComposer />
      <GlobalTeamComposer />
    </CreationDestinationProvider>
  );
}
