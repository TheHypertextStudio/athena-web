'use client';

/** The side panel every page shares for opening a Library item. */
import { Sheet, SheetContent, SheetTitle } from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useState } from 'react';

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
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (item === null) setExpanded(false);
  }, [item]);

  const toggleExpanded = useCallback((): void => {
    setExpanded((current) => !current);
  }, []);

  const handleEscapeKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      if (!expanded) return;
      event.preventDefault();
      setExpanded(false);
    },
    [expanded],
  );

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
          presentation={expanded ? 'fullscreen' : 'responsive-fullscreen'}
          aria-describedby={undefined}
          onOpenAutoFocus={focusPanel}
          onEscapeKeyDown={handleEscapeKeyDown}
        >
          <ResourcePanel
            resource={item}
            Heading={SheetTitle}
            expanded={expanded}
            onToggleExpanded={toggleExpanded}
            expandClassName="hidden sm:inline-flex"
            backLabel="Back"
            backClassName={expanded ? undefined : 'sm:hidden'}
            closeClassName={expanded ? 'hidden' : 'hidden sm:inline-flex'}
            onClose={close}
          />
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
