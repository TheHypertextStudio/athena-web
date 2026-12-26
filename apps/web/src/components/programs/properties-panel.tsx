'use client';

import { WorkspaceActorPicker } from '@/components/people/workspace-actor-picker';

/**
 * The program properties chips — status, health, owner, team, cadence, and visibility.
 *
 * @remarks
 * A Program is an ongoing line of work (which may also complete or archive), so its editable
 * metadata is operational: its lifecycle status, its current health verdict, who owns it, which
 * steward team tends it, its update cadence, and its visibility. Each property is an interactive
 * chip picker that assigns the value through the program PATCH RPC (the host page owns the
 * optimistic mutation + rollback); an unset owner/team/health reads as a calm "Set <field>"
 * affordance rather than a dead row. A Program PATCH requires `manage`, so the host gates
 * `canEdit` on that capability and the chips render read-only otherwise.
 *
 * Presentational + controlled: it renders a *fragment* of chip pickers (the host wraps them in an
 * {@link EntityMetadataRow}) laid out in the canonical order Status → Health → Owner → Team →
 * Update cadence → Visibility. It takes pre-resolved {@link PickerOption}s and current values, and
 * reports each change through a typed `onChange`. The host resolves members/teams into options and
 * owns the PATCH.
 */
import { type Health, type Visibility } from '@docket/work/capability-contract';
import { type InitiativeUpdateCadence } from '@docket/work/initiative-contract';
import { type ProgramStatus } from '@docket/work/program-contract';
import { EntityPicker, EnumPicker, type PickerOption } from '@docket/ui/components';
import { Activity, Users } from '@docket/ui/icons';
import { type JSX, useMemo } from 'react';

import { INITIATIVE_CADENCE_LABEL } from '@/components/initiatives/properties-panel';
import {
  enumOptions,
  HEALTH_OPTIONS,
  statusOptions,
  VISIBILITY_OPTIONS,
} from '@/components/pickers/options';
import { useStatusRegistry } from '@/components/statuses/status-registry';
import {
  ENTITY_METADATA_CHIP_CLASS,
  EntityMetadataItem,
} from '@/components/views/entity-detail-layout';

const CADENCE_ORDER: readonly InitiativeUpdateCadence[] = [
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'none',
];

/** Props for {@link ProgramPropertiesPanel}. */
export interface ProgramPropertiesPanelProps {
  /** The current owner actor id, or `null` when unassigned. */
  ownerId: string | null;
  /** Member options for the owner picker (each carrying an `ActorAvatar`). */
  memberOptions: readonly PickerOption[];
  /** Whether the owner-picker roster is loading after the picker opened. */
  ownerLoading?: boolean;
  /** Observe owner-picker visibility so the host can load the roster on demand. */
  onOwnerPickerOpenChange?: (open: boolean) => void;
  /** The current steward team id, or `null` when unassigned. */
  teamId?: string | null;
  /** Team options for the steward team picker. */
  teamOptions?: readonly PickerOption[];
  /** Whether the team-picker roster is loading. */
  teamLoading?: boolean;
  /** Observe team-picker visibility so the host can load teams on demand. */
  onTeamPickerOpenChange?: (open: boolean) => void;
  /** Expected interval between status updates. */
  updateCadence?: InitiativeUpdateCadence;
  /** The current program status. */
  status: ProgramStatus;
  /** The current health verdict, or `null` when unset. */
  health: Health | null;
  /** The current visibility. */
  visibility: Visibility;
  /** Whether the actor may edit (holds `manage`); chips are read-only when false. */
  canEdit: boolean;
  /** Assign the owner (or `null` to clear). */
  onOwnerChange: (ownerId: string | null) => void;
  /** Assign the steward team (or `null` to clear). */
  onTeamChange?: (teamId: string | null) => void;
  /** Set the expected update cadence. */
  onCadenceChange?: (cadence: InitiativeUpdateCadence) => void;
  /** Set the program status. */
  onStatusChange: (status: ProgramStatus) => void;
  /** Set the health verdict (or `null` to clear). */
  onHealthChange: (health: Health | null) => void;
  /** Set the visibility. */
  onVisibilityChange: (visibility: Visibility) => void;
}

/** Shared chip trigger wiring so every property in the metadata row reads as the same pill. */
const CHIP = { triggerVariant: 'ghost', triggerClassName: ENTITY_METADATA_CHIP_CLASS } as const;

/**
 * The interactive program properties chips.
 *
 * @param props - The {@link ProgramPropertiesPanelProps}.
 * @returns the fragment of chip pickers.
 */
export function ProgramPropertiesPanel({
  status,
  health,
  canEdit,
  onStatusChange,
  onHealthChange,
  ...otherProps
}: ProgramPropertiesPanelProps): JSX.Element {
  const readOnly = !canEdit;
  const statuses = useStatusRegistry();
  const programStatusOptions = useMemo(
    () => statusOptions(statuses.statusesFor('program')),
    [statuses],
  );

  return (
    <>
      <EntityMetadataItem priority={0}>
        <EnumPicker
          options={programStatusOptions}
          value={status}
          onChange={(next) => {
            if (next) onStatusChange(next);
          }}
          placeholder="Set status"
          ariaLabel="Status"
          readOnly={readOnly}
          {...CHIP}
        />
      </EntityMetadataItem>
      <EntityMetadataItem priority={1}>
        <EnumPicker<Health>
          options={HEALTH_OPTIONS}
          value={health}
          onChange={onHealthChange}
          placeholder="Set health"
          triggerIcon={<Activity className="text-on-surface-variant size-4" />}
          clearLabel="No health"
          ariaLabel="Health"
          readOnly={readOnly}
          {...CHIP}
        />
      </EntityMetadataItem>
      <ProgramStewardChips {...otherProps} readOnly={readOnly} />
      <ProgramReportingChips {...otherProps} readOnly={readOnly} />
    </>
  );
}

/** The panel props a chip group reads, plus whether its chips may change anything. */
type ChipGroupProps<K extends keyof ProgramPropertiesPanelProps> = Pick<
  ProgramPropertiesPanelProps,
  K
> & { readonly readOnly: boolean };

type ProgramStewardChipsProps = ChipGroupProps<
  | 'ownerId'
  | 'memberOptions'
  | 'ownerLoading'
  | 'onOwnerPickerOpenChange'
  | 'teamId'
  | 'teamOptions'
  | 'teamLoading'
  | 'onTeamPickerOpenChange'
  | 'onOwnerChange'
  | 'onTeamChange'
>;

/** Who tends the Program: its owner and its steward team. */
function ProgramStewardChips({
  ownerId,
  memberOptions,
  ownerLoading,
  onOwnerPickerOpenChange,
  teamId = null,
  teamOptions = [],
  teamLoading,
  onTeamPickerOpenChange,
  readOnly,
  onOwnerChange,
  onTeamChange,
}: ProgramStewardChipsProps): JSX.Element {
  return (
    <>
      <EntityMetadataItem priority={2}>
        <WorkspaceActorPicker
          options={memberOptions}
          value={ownerId}
          onChange={onOwnerChange}
          placeholder="Set owner"
          clearLabel="No owner"
          ariaLabel="Owner"
          loading={ownerLoading ?? false}
          {...(onOwnerPickerOpenChange ? { onOpenChange: onOwnerPickerOpenChange } : {})}
          readOnly={readOnly}
          {...CHIP}
        />
      </EntityMetadataItem>
      <EntityMetadataItem priority={3}>
        <EntityPicker
          options={teamOptions}
          value={teamId}
          onChange={(next) => {
            onTeamChange?.(next);
          }}
          placeholder="Set team"
          searchPlaceholder="Search teams…"
          emptyText="No teams"
          triggerIcon={<Users className="text-on-surface-variant size-4" />}
          clearLabel="No team"
          ariaLabel="Team"
          loading={teamLoading ?? false}
          {...(onTeamPickerOpenChange ? { onOpenChange: onTeamPickerOpenChange } : {})}
          readOnly={readOnly || !onTeamChange}
          {...CHIP}
        />
      </EntityMetadataItem>
    </>
  );
}

type ProgramReportingChipsProps = ChipGroupProps<
  'updateCadence' | 'visibility' | 'onCadenceChange' | 'onVisibilityChange'
>;

/** How often the Program reports, and who can see it. */
function ProgramReportingChips({
  updateCadence = 'monthly',
  visibility,
  readOnly,
  onCadenceChange,
  onVisibilityChange,
}: ProgramReportingChipsProps): JSX.Element {
  return (
    <>
      <EntityMetadataItem priority={4}>
        <EnumPicker<InitiativeUpdateCadence>
          options={enumOptions(CADENCE_ORDER, INITIATIVE_CADENCE_LABEL)}
          value={updateCadence}
          onChange={(next) => {
            if (next) onCadenceChange?.(next);
          }}
          placeholder="Choose cadence"
          ariaLabel="Update cadence"
          readOnly={readOnly || !onCadenceChange}
          {...CHIP}
        />
      </EntityMetadataItem>
      <EntityMetadataItem priority={5}>
        <EnumPicker<Visibility>
          options={VISIBILITY_OPTIONS}
          value={visibility}
          onChange={(next) => {
            if (next) onVisibilityChange(next);
          }}
          placeholder="Set visibility"
          ariaLabel="Visibility"
          readOnly={readOnly}
          {...CHIP}
        />
      </EntityMetadataItem>
    </>
  );
}
