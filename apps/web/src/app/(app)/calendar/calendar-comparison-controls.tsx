'use client';

/**
 * `(app)/calendar/calendar-comparison-controls` — the People popover.
 *
 * @remarks
 * These controls used to render inline in the page's flex column, above the grid: a bordered
 * `<section>` holding a bordered `<Select>` (styled from the *legacy* `border-outline` /
 * `bg-surface` pair, one row away from MD3-tokenized neighbours) and one bordered chip per
 * person carrying a bare checkbox and a name. It cost roughly 90px of vertical budget whenever the
 * People axis was active and was a material contributor to the calendar collapsing to 5.55% of the
 * viewport.
 *
 * Choosing who to compare is a *setting*, so it now lives behind a trailing toolbar control that
 * costs one button of width and nothing when closed. Inside, the border boxes are gone — a popover
 * already is a surface, and a border drawn inside one is pure noise — and every control resolves to
 * the same MD3 token system as the rest of the row. People are a searchable list, so a large
 * workspace is as quick to pick from as a small one.
 *
 * @see {@link CalendarComparisonControls}
 */
import type { OrgSummary } from '../../../lib/contracts/organization';
import { EntitySelect, PickerList } from '@docket/ui/components';
import { ChevronDown, Users } from '@docket/ui/icons';
import {
  Avatar,
  AvatarFallback,
  Button,
  type ButtonProps,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
} from '@docket/ui/primitives';
import type { JSX } from 'react';

import { CALENDAR_CONTROL_CLASS } from '@/components/calendar/calendar-toolbar-control';

import type { ComparisonMember } from './use-calendar-people-axis';

/**
 * The People popover's trigger. `PopoverTrigger asChild` hands it the open state, handlers, and
 * ref through its props, which pass straight onto the button.
 *
 * @param props - Button props supplied by the popover trigger.
 * @returns The labelled toolbar button.
 */
function PeopleTrigger(props: ButtonProps): JSX.Element {
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label="People"
      className={CALENDAR_CONTROL_CLASS}
      {...props}
    >
      <Users className="size-4" aria-hidden="true" />
      <span className="hidden @2xl:inline">People</span>
      <ChevronDown className="hidden size-4 opacity-60 @2xl:inline" aria-hidden="true" />
    </Button>
  );
}

/**
 * Reduce a display name to at most two initials for the avatar fallback.
 *
 * @param displayName - The member's rendered name.
 * @returns one or two uppercase initials, or `'?'` for an empty name.
 */
function initials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/** Props for selecting the workspace and people represented by comparison lanes. */
export interface CalendarComparisonControlsProps {
  readonly workspaces: readonly OrgSummary[];
  readonly workspaceId: string;
  readonly members: readonly ComparisonMember[];
  readonly selectedActorIds: readonly string[];
  readonly membersPending: boolean;
  readonly onWorkspaceChange: (workspaceId: string) => void;
  readonly onActorChange: (actorId: string, selected: boolean) => void;
}

/**
 * The toolbar's People control — which workspace and which people the lanes compare.
 *
 * @param props - The {@link CalendarComparisonControlsProps}.
 * @returns the trigger and its comparison popover.
 *
 * @example
 * ```tsx
 * <CalendarComparisonControls
 *   workspaces={peopleAxis.sharedWorkspaces}
 *   workspaceId={peopleAxis.comparisonOrgId}
 *   members={peopleAxis.activeMembers}
 *   selectedActorIds={peopleAxis.selectedActorIds}
 *   membersPending={peopleAxis.membersPending}
 *   onWorkspaceChange={peopleAxis.selectWorkspace}
 *   onActorChange={peopleAxis.toggleActor}
 * />
 * ```
 */
export function CalendarComparisonControls({
  workspaces,
  workspaceId,
  members,
  selectedActorIds,
  membersPending,
  onWorkspaceChange,
  onActorChange,
}: CalendarComparisonControlsProps): JSX.Element {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <PeopleTrigger />
      </PopoverTrigger>
      <PopoverContent presentation="panel" width="xl" align="end" aria-label="People">
        <PopoverBody className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-label-large text-on-surface-variant px-1">Workspace</span>
            <EntitySelect
              value={workspaceId}
              onChange={onWorkspaceChange}
              placeholder={workspaces.length === 0 ? 'No shared workspaces' : undefined}
              options={workspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              }))}
            />
          </label>

          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-label-large text-on-surface-variant px-1">People</span>
            {members.length > 0 ? (
              <PickerList
                multiple
                ariaLabel="People"
                searchPlaceholder="Find a person…"
                selected={selectedActorIds}
                options={members.map((member) => ({
                  value: member.actorId,
                  label: member.displayName,
                  icon: (
                    <Avatar className="size-6 shrink-0">
                      <AvatarFallback className="text-label-medium">
                        {initials(member.displayName)}
                      </AvatarFallback>
                    </Avatar>
                  ),
                }))}
                onSelect={(actorId) => {
                  onActorChange(actorId, !selectedActorIds.includes(actorId));
                }}
              />
            ) : membersPending ? (
              // placeholder: workspace people available for calendar comparison — unknown until org members resolve
              <p className="text-body-medium text-on-surface-variant px-1">Loading people…</p>
            ) : (
              <p role="status" className="text-body-medium text-on-surface-variant px-1">
                No people available.
              </p>
            )}
          </div>

          {/*
          The permission model is not obvious from the lanes alone, so it is stated here rather than
          in a bordered box beside the grid — supporting text inside the control it explains.
        */}
          <p className="text-body-medium text-on-surface-variant px-1">
            Details appear only from layers each person shared with this workspace. Private provider
            events always appear as Busy.
          </p>
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}
