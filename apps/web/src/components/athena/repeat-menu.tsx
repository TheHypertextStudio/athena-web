'use client';

/** The Repeat choices, shared by a piece of work's own menu and the list of repeating work. */
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@docket/ui/primitives';
import type { JSX } from 'react';

import {
  intervalLabel,
  NO_REPEAT,
  ON_CHANGE,
  REPEAT_INTERVALS,
  repeatPaused,
  repeatValue,
} from '@/lib/athena/repeats';

import type { AssignmentRepeat } from './use-assignment-repeat';

/** Props for {@link RepeatMenuItems}. */
export interface RepeatMenuProps {
  readonly repeat: AssignmentRepeat;
}

/** The offered intervals, plus the current one when it was set somewhere else. */
function intervalsWith(value: string): readonly number[] {
  const current = Number(value);
  if (!Number.isFinite(current) || REPEAT_INTERVALS.includes(current)) return REPEAT_INTERVALS;
  return [...REPEAT_INTERVALS, current].sort((a, b) => a - b);
}

/** How often the work repeats, then Pause or Resume while it does. */
export function RepeatMenuItems({ repeat }: RepeatMenuProps): JSX.Element {
  const { assignment } = repeat;
  const value = repeatValue(assignment);
  const paused = assignment ? repeatPaused(assignment) : false;
  return (
    <>
      <DropdownMenuLabel>Repeat</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={repeat.choose}>
        <DropdownMenuRadioItem value={NO_REPEAT}>Does not repeat</DropdownMenuRadioItem>
        {intervalsWith(value).map((minutes) => (
          <DropdownMenuRadioItem key={minutes} value={String(minutes)}>
            {intervalLabel(minutes)}
          </DropdownMenuRadioItem>
        ))}
        {value === ON_CHANGE ? (
          <DropdownMenuRadioItem value={ON_CHANGE}>When it changes</DropdownMenuRadioItem>
        ) : null}
      </DropdownMenuRadioGroup>
      {assignment ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            inset
            onSelect={() => {
              repeat.setPaused(!paused);
            }}
          >
            {paused ? 'Resume repeating' : 'Pause repeating'}
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}
