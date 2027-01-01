'use client';

import * as React from 'react';

/** Set on the element a menu was raised from, while the menu is open. Styled in components.css. */
export const OPENER_ATTRIBUTE = 'data-menu-open';

/**
 * Keep the element that raised a menu or picker looking pressed while it is open.
 *
 * @remarks
 * A `Popover`, `DropdownMenu` or `Dialog` trigger needs nothing: it is styled by its own ARIA.
 * This is for a surface anchored to an element that is not its trigger, such as a right-clicked
 * row.
 *
 * @param element - The element the surface was raised from, or `null` when there is none.
 */
export function useMarkOpener(element: Element | null | undefined): void {
  React.useEffect(() => {
    element?.setAttribute(OPENER_ATTRIBUTE, '');
    return () => element?.removeAttribute(OPENER_ATTRIBUTE);
  }, [element]);
}
