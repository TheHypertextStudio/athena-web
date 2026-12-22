'use client';

/**
 * A compact, styled control for choosing which team a new piece of work lands in.
 *
 * @remarks
 * Org work is always created against a specific team (each team owns its own workflow states
 * and Triage queue). Most orgs have a single team — the seeded "General" team — so this
 * control renders nothing when there is one (or zero) team to choose from: the lone team is
 * implied and a picker would be noise. When an org has several teams it renders a
 * searchable {@link OptionPicker} so the caller can retarget the create without
 * leaving the inline composer. It is a controlled component: the parent owns the selected
 * `teamId` and is told of changes through {@link TeamPickerProps.onChange}.
 *
 * @see {@link useActiveOrg} for the `teams` + `defaultTeamId` this picker is driven from.
 */
import { defaultEntityDisplay } from '@docket/work/entity-display-contract';
import { type TeamOut } from '../../lib/contracts/team';
import { OptionPicker } from '@docket/ui/components';
import type { JSX } from 'react';

import { EntityIconGlyph } from '@/components/entity-display/entity-icon-glyph';
import { api } from '@/lib/api';
import { fetchAllEntityDisplays } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, useApiListQuery } from '@/lib/query';

/** Props for {@link TeamPicker}. */
export interface TeamPickerProps {
  /** The teams the work may be created in (typically the active org's teams). */
  teams: readonly TeamOut[];
  /** The currently-selected team id, or `null` before teams resolve. */
  value: string | null;
  /** Notify the parent that a different team was chosen. */
  onChange: (teamId: string) => void;
  /** Disable the control (e.g. while a create is in flight). */
  disabled?: boolean | undefined;
  /** Optional extra classes for the trigger button. */
  className?: string | undefined;
}

/**
 * The inline team selector for create composers.
 *
 * @param props - The {@link TeamPickerProps}.
 * @returns the rendered picker, or `null` when there is nothing meaningful to choose between.
 */
export function TeamPicker({
  teams,
  value,
  onChange,
  disabled,
  className,
}: TeamPickerProps): JSX.Element | null {
  // Avoid mounting the display query when there is no choice to render. Several lightweight
  // composer hosts intentionally omit a QueryClient when a lone team is implied.
  if (teams.length <= 1) return null;

  return (
    <TeamPickerControl
      teams={teams}
      value={value}
      onChange={onChange}
      disabled={disabled}
      className={className}
    />
  );
}

/** Renders the query-backed team selector once a workspace exposes a real choice. */
function TeamPickerControl({
  teams,
  value,
  onChange,
  disabled,
  className,
}: TeamPickerProps): JSX.Element {
  const organizationId = teams[0]?.organizationId ?? '';
  const teamDisplaysQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.entityDisplays(organizationId, 'team'),
      () => fetchAllEntityDisplays(api, organizationId, 'team'),
      'Could not load team icons.',
      { enabled: organizationId.length > 0 },
    ),
  );
  const displayById = new Map(
    (teamDisplaysQ.data?.items ?? []).map((display) => [display.subjectId, display]),
  );

  return (
    <OptionPicker
      ariaLabel="Team"
      searchPlaceholder="Find a team…"
      placeholder="Select team"
      value={value}
      disabled={disabled}
      triggerClassName={className}
      onChange={(next) => {
        if (next !== null) onChange(next);
      }}
      options={teams.map((team) => {
        const display = displayById.get(team.id) ?? defaultEntityDisplay('team', team.id);
        return {
          value: team.id,
          label: team.name,
          keywords: [team.key],
          icon: (
            <EntityIconGlyph
              subjectType="team"
              glyph={display.glyph}
              colorKey={display.colorKey}
              customColor={display.customColor}
              size={16}
            />
          ),
        };
      })}
    />
  );
}
