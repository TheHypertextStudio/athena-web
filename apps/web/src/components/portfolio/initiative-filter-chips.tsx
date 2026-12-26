'use client';

/**
 * Initiative spotlight chips for the Hub Portfolio.
 *
 * Activating a chip spotlights linked Projects and Programs (including Projects inside a linked
 * Program) and dims non-matching rows without hiding them. Activating the active chip clears it.
 */
import { cn } from '@docket/ui';
import { getOrgAccent } from '@docket/ui/lib/org-accent';
import type { JSX } from 'react';

import type { HubInitiativeSummary } from '@/lib/contracts/hub';

/** Props for {@link InitiativeFilterChips}. */
export interface InitiativeFilterChipsProps {
  /** Active org Initiatives available to spotlight. */
  readonly initiatives: readonly HubInitiativeSummary[];
  /** Currently spotlighted Initiative id, or null when all rows are at full emphasis. */
  readonly activeInitiativeId: string | null;
  /** Called with an Initiative id to spotlight, or null to clear the spotlight. */
  readonly onSelect: (initiativeId: string | null) => void;
}

/**
 * Render toggleable chips that spotlight one Initiative's linked work on the portfolio timeline.
 *
 * @param props - The {@link InitiativeFilterChipsProps}.
 * @returns the chip group, or null when no active Initiatives are present.
 */
export function InitiativeFilterChips({
  initiatives,
  activeInitiativeId,
  onSelect,
}: InitiativeFilterChipsProps): JSX.Element | null {
  if (initiatives.length === 0) return null;

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Spotlight an initiative"
    >
      <span className="text-on-surface-variant text-label-medium mr-1">Initiatives</span>
      {initiatives.map((initiative) => {
        const active = activeInitiativeId === initiative.id;
        return (
          <button
            key={initiative.id}
            type="button"
            aria-pressed={active}
            onClick={() => {
              onSelect(active ? null : initiative.id);
            }}
            className={cn(
              'focus-visible:ring-ring text-label-large inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
              active
                ? 'bg-surface-container-highest text-on-surface'
                : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
            )}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: getOrgAccent(initiative.organizationId) }}
            />
            <span className="max-w-[14rem] truncate">{initiative.name}</span>
          </button>
        );
      })}
    </div>
  );
}
