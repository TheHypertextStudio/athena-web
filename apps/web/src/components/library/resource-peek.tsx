'use client';

/** The side panel every page shares for opening a Library item. */
import { Sheet, SheetContent, SheetTitle } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { ResourcePanel } from './resource-panel';
import { useResourcePeek } from './use-resource-peek';

/** Focus the panel itself, so opening it doesn't show the first button's tooltip. */
function focusPanel(event: Event): void {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
}

/** Show the item named in the address, over whatever page is open. Fills a phone's screen. */
export function ResourcePeek(): JSX.Element {
  const { item, close } = useResourcePeek();
  return (
    <Sheet
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {item ? (
        <SheetContent
          side="right"
          size="wide"
          presentation="responsive-fullscreen"
          aria-describedby={undefined}
          onOpenAutoFocus={focusPanel}
        >
          <ResourcePanel resource={item} Heading={SheetTitle} onClose={close} />
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
