'use client';

/**
 * Initiative spotlight picker for the Hub Portfolio.
 *
 * Renders a compact searchable picker instead of a wrapped cloud of pills so the timeline stays
 * visible regardless of how many Initiatives exist across organizations. Selecting an Initiative
 * spotlights linked Projects and Programs (including Projects inside a linked Program) and dims
 * non-matching rows without hiding them.
 */
import { OptionPicker, type PickerOption } from '@docket/ui/components';
import { ChevronDown, Target, X } from '@docket/ui/icons';
import { getOrgAccent } from '@docket/ui/lib/org-accent';
import { Button, IconButton } from '@docket/ui/primitives';
import { type JSX, useMemo } from 'react';

import type { HubInitiativeSummary } from '@/lib/contracts/hub';

/** Props for {@link InitiativeFilterChips}. */
export interface InitiativeFilterChipsProps {
  /** Active org Initiatives available to spotlight (pre-scoped when an org is focused). */
  readonly initiatives: readonly HubInitiativeSummary[];
  /** Optional map of org id to display name for grouping and search keywords. */
  readonly orgNames?: ReadonlyMap<string, string>;
  /** Currently spotlighted Initiative id, or null when all rows are at full emphasis. */
  readonly activeInitiativeId: string | null;
  /** Called with an Initiative id to spotlight, or null to clear the spotlight. */
  readonly onSelect: (initiativeId: string | null) => void;
}

/**
 * Render a compact searchable picker that spotlights one Initiative on the portfolio timeline.
 *
 * @param props - The {@link InitiativeFilterChipsProps}.
 * @returns the picker trigger (plus quick-clear button when active), or null when empty.
 */
export function InitiativeFilterChips({
  initiatives,
  orgNames,
  activeInitiativeId,
  onSelect,
}: InitiativeFilterChipsProps): JSX.Element | null {
  const options = useMemo(
    () => buildInitiativeOptions(initiatives, orgNames),
    [initiatives, orgNames],
  );
  const activeInitiative = useMemo(
    () => initiatives.find((item) => item.id === activeInitiativeId) ?? null,
    [activeInitiativeId, initiatives],
  );

  if (initiatives.length === 0) return null;

  return (
    <div className="flex items-center gap-1" role="group" aria-label="Spotlight an initiative">
      <OptionPicker
        options={options}
        value={activeInitiativeId}
        onChange={onSelect}
        placeholder="Initiatives"
        searchPlaceholder="Search initiatives…"
        emptyText="No matching initiatives"
        clearLabel="All initiatives"
        ariaLabel="Spotlight an initiative"
        trigger={
          <Button
            variant={activeInitiative ? 'secondary' : 'ghost'}
            size="sm"
            className="text-on-surface-variant hover:text-on-surface min-h-10 max-w-[16rem] gap-1.5 @2xl:min-h-8"
          >
            {activeInitiative ? (
              <OrgAccentDot orgId={activeInitiative.organizationId} />
            ) : (
              <Target className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{activeInitiative?.name ?? 'Initiatives'}</span>
            <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
          </Button>
        }
      />
      {activeInitiative ? (
        <IconButton
          label="Clear initiative spotlight"
          size="sm"
          variant="ghost"
          className="min-h-10 min-w-10 @2xl:min-h-8 @2xl:min-w-8"
          onClick={() => {
            onSelect(null);
          }}
        >
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  );
}

/** Props for {@link OrgAccentDot}. */
interface OrgAccentDotProps {
  readonly orgId: string;
}

/** Small deterministic org accent swatch rendered beside each Initiative option. */
function OrgAccentDot({ orgId }: OrgAccentDotProps): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: getOrgAccent(orgId) }}
    />
  );
}

/** Convert Initiatives into sorted picker options, grouped by org when spanning multiple orgs. */
function buildInitiativeOptions(
  initiatives: readonly HubInitiativeSummary[],
  orgNames: ReadonlyMap<string, string> | undefined,
): PickerOption[] {
  const uniqueOrgIds = new Set(initiatives.map((item) => item.organizationId));
  const showOrgGroups = uniqueOrgIds.size > 1 && orgNames !== undefined;

  return [...initiatives]
    .sort((a, b) => {
      if (showOrgGroups) {
        const orgCompare = (orgNames.get(a.organizationId) ?? '').localeCompare(
          orgNames.get(b.organizationId) ?? '',
        );
        if (orgCompare !== 0) return orgCompare;
      }
      return a.name.localeCompare(b.name);
    })
    .map((initiative) => {
      const orgLabel = orgNames?.get(initiative.organizationId);
      const linkCount = initiative.projectIds.length + initiative.programIds.length;
      return {
        value: initiative.id,
        label: initiative.name,
        group: showOrgGroups && orgLabel ? orgLabel : undefined,
        icon: <OrgAccentDot orgId={initiative.organizationId} />,
        hint: linkCount > 0 ? String(linkCount) : undefined,
        keywords: orgLabel ? [orgLabel] : undefined,
      };
    });
}
