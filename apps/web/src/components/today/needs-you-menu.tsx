'use client';

/** `today/needs-you-menu` — the menu that defers a Needs attention row or asks for context on it. */
import { MoreHorizontal } from '@docket/ui/icons';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { AskForContextDialog } from './ask-for-context-dialog';
import { DeferTimeDialog } from './defer-time-dialog';
import { deferTimes, earliestExpiry } from './needs-you-items';
import type { NeedsYouActions, NeedsYouTarget } from './use-needs-you-actions';

/** Props for {@link NeedsYouMenu}. */
export interface NeedsYouMenuProps {
  readonly target: NeedsYouTarget;
  /** The Task's title, which names the menu for a screen reader. */
  readonly title: string;
  readonly organizationId: string;
  readonly displayTimezone: string;
  readonly actions: NeedsYouActions;
}

/** Which dialog the menu opened. */
type OpenDialog = 'time' | 'context' | null;

/** Defer times, a time of the person's own, and asking for context. */
export function NeedsYouMenu({
  target,
  title,
  organizationId,
  displayTimezone,
  actions,
}: NeedsYouMenuProps): JSX.Element {
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const before = earliestExpiry(target.items);
  const times = deferTimes({ now: new Date(), displayTimezone, before });
  const deferUntil = (until: string): void => {
    actions.defer({ ...target, until, title });
  };
  const close = (): void => {
    setDialog(null);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" iconOnly aria-label={`More actions for ${title}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Snooze</DropdownMenuLabel>
          {times.map(({ label, until }) => (
            <DropdownMenuItem
              key={label}
              onSelect={() => {
                deferUntil(until);
              }}
            >
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            onSelect={() => {
              setDialog('time');
            }}
          >
            Pick a time
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setDialog('context');
            }}
          >
            Ask for context
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'time' ? (
        <DeferTimeDialog
          displayTimezone={displayTimezone}
          before={before}
          onDefer={deferUntil}
          onClose={close}
        />
      ) : null}
      {dialog === 'context' ? (
        <AskForContextDialog
          target={target}
          organizationId={organizationId}
          actions={actions}
          onClose={close}
        />
      ) : null}
    </>
  );
}
