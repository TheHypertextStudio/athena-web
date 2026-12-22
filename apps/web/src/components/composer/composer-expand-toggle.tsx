'use client';

import { Maximize, Minimize } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

/** Props for {@link ComposerExpandToggle}. */
export interface ComposerExpandToggleProps {
  readonly expanded: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}

/** The composer's corner control for giving the description more room. */
export function ComposerExpandToggle({
  expanded,
  disabled,
  onToggle,
}: ComposerExpandToggleProps): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      iconOnly
      controlSize="sm"
      aria-label={expanded ? 'Collapse editor' : 'Expand editor'}
      aria-pressed={expanded}
      disabled={disabled}
      onClick={onToggle}
      className="coarse:right-[3.75rem] absolute top-4 right-12 z-10 hidden sm:inline-flex"
    >
      {expanded ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
    </Button>
  );
}
