'use client';

import { useEffect } from 'react';

import { useActiveOrg } from '@/components/active-org';

import { useCreateObject } from './create-object-provider';
import { isCreateKey, isNewChord, overlayIsOpen } from './create-shortcut';

/**
 * Open the create composer on `C` or the platform's "new" chord while Docket has focus.
 *
 * @remarks
 * It opens on a task, and the composer's own kind picker switches from there. An open dialog,
 * menu, or composer keeps the keyboard. The chord is still claimed in that case, so an installed
 * window never answers it by opening a second window over the work in progress. Without a
 * workspace to create in, both keys are left alone.
 */
export function useCreateShortcut(): void {
  const { openCreate } = useCreateObject();
  const { orgs } = useActiveOrg();
  const enabled = orgs.length > 0;

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !(isNewChord(event) || isCreateKey(event))) return;
      const blocked = overlayIsOpen();
      if (blocked && !isNewChord(event)) return;
      event.preventDefault();
      if (blocked || event.repeat) return;
      openCreate({ kind: 'task', sameWorkspaceCompletion: 'open', kindSwitchable: true });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, openCreate]);
}
