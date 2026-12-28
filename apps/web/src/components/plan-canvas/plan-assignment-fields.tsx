'use client';

/**
 * `components/plan-canvas/plan-assignment-fields` — who and which team, picked from the roster.
 *
 * @remarks
 * The plan's roster names every active person in the workspace with the teams they are on, and
 * every live team. A node that carries a team (a project or a task) picks the team first; the
 * person picker then lists only that team's people, so a feature task goes to someone on
 * Product and an engineering subtask to someone on Engineering. The pickers show names and store
 * ids. Avatars come from the workspace's member options when the roster's person is among them.
 */
import type { PickerOption } from '@docket/ui/components';
import { ActorPicker, EnumPicker } from '@docket/ui/components';
import type { PlanNode, PlanRoster } from '@docket/work/plan-draft-contract';
import { type JSX, type ReactNode, useMemo } from 'react';

/** The classes a picker trigger takes so it reads as a field beside the text fields. */
export const FIELD_TRIGGER =
  'bg-surface-container-highest hover:bg-surface-container-high w-full justify-start';

/** Props for {@link PlanFieldRow}. */
export interface PlanFieldRowProps {
  readonly label: string;
  readonly children: ReactNode;
}

/** A labelled row wrapping a picker that reads as a field. */
export function PlanFieldRow({ label, children }: PlanFieldRowProps): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-on-surface-variant text-label-large">{label}</span>
      {children}
    </div>
  );
}

/** The person fields a node may carry. */
export type PersonKey = 'ownerId' | 'leadId' | 'assigneeId';

/** The person field a kind carries. */
export interface PersonField {
  readonly key: PersonKey;
  readonly label: string;
  readonly placeholder: string;
  readonly clearLabel: string;
}

/** The person field for a kind: owner, lead, or assignee (none for milestone). */
export function personField(kind: PlanNode['kind']): PersonField | null {
  switch (kind) {
    case 'initiative':
    case 'program':
      return { key: 'ownerId', label: 'Owner', placeholder: 'Set owner', clearLabel: 'No owner' };
    case 'project':
      return { key: 'leadId', label: 'Lead', placeholder: 'Set lead', clearLabel: 'No lead' };
    case 'milestone':
      return null;
    case 'task':
      return {
        key: 'assigneeId',
        label: 'Assignee',
        placeholder: 'Assign',
        clearLabel: 'Unassigned',
      };
  }
}

/** Whether a kind carries an owning team. */
export function carriesTeam(kind: PlanNode['kind']): boolean {
  return kind === 'project' || kind === 'program' || kind === 'task';
}

/** What {@link rosterPersonOptions} reads. */
export interface RosterPersonInput {
  readonly roster: PlanRoster;
  /** The workspace's member options, for their avatars. */
  readonly memberOptions: readonly PickerOption[];
  /** The node's team; people off it are left out. Null lists everyone. */
  readonly teamId: string | null;
  /** The person set now, kept in the list so the field still names them. */
  readonly currentId: string | null;
  /** Optional actor kind filter (`human` for owners/leads/assignees, `agent` for delegates). */
  readonly kindFilter?: 'human' | 'agent' | undefined;
}

/**
 * The people or agents a node may name, as picker options.
 */
export function rosterPersonOptions({
  roster,
  memberOptions,
  teamId,
  currentId,
  kindFilter,
}: RosterPersonInput): readonly PickerOption[] {
  if (roster.people.length === 0) return kindFilter === 'agent' ? [] : memberOptions;
  const teamName = new Map(roster.teams.map((team) => [team.id, team.name]));
  const iconOf = new Map(memberOptions.map((option) => [option.value, option.icon]));
  return roster.people
    .filter((person) => {
      if (person.actorId === currentId) return true;
      const matchesKind =
        kindFilter === undefined ||
        (kindFilter === 'agent' ? person.kind === 'agent' : person.kind !== 'agent');
      if (!matchesKind) return false;
      return teamId === null || (person.teamIds as readonly string[]).includes(teamId);
    })
    .map((person) => {
      const teams = person.teamIds
        .map((id) => teamName.get(id))
        .filter((name): name is string => name !== undefined);
      return {
        value: person.actorId,
        label: person.name,
        icon: iconOf.get(person.actorId),
        ...(teamId === null && teams.length > 0 ? { hint: teams.join(', ') } : {}),
      };
    });
}

/** Props for {@link PlanAssignmentFields}. */
export interface PlanAssignmentFieldsProps {
  readonly node: PlanNode;
  readonly roster: PlanRoster;
  readonly memberOptions: readonly PickerOption[];
  readonly canEdit: boolean;
  readonly setField: (fields: Record<string, unknown>) => void;
}

interface TeamFieldProps {
  readonly roster: PlanRoster;
  readonly teamId: string | null;
  readonly canEdit: boolean;
  readonly setField: (fields: Record<string, unknown>) => void;
}

function TeamField({ roster, teamId, canEdit, setField }: TeamFieldProps): JSX.Element {
  const teamOptions = useMemo<readonly PickerOption[]>(
    () => roster.teams.map((team) => ({ value: team.id, label: team.name })),
    [roster.teams],
  );
  return (
    <PlanFieldRow label="Team">
      <EnumPicker
        options={teamOptions}
        value={teamId}
        placeholder="Set team"
        clearLabel="No team"
        ariaLabel="Team"
        disabled={!canEdit || teamOptions.length === 0}
        triggerVariant="ghost"
        triggerClassName={FIELD_TRIGGER}
        onChange={(value) => {
          setField({ teamId: value });
        }}
      />
    </PlanFieldRow>
  );
}

interface DelegateFieldProps {
  readonly node: PlanNode;
  readonly roster: PlanRoster;
  readonly memberOptions: readonly PickerOption[];
  readonly canEdit: boolean;
  readonly setField: (fields: Record<string, unknown>) => void;
}

function DelegateField({
  node,
  roster,
  memberOptions,
  canEdit,
  setField,
}: DelegateFieldProps): JSX.Element | null {
  const delegateId = node.fields.delegateId ?? null;
  const agents = useMemo(
    () =>
      rosterPersonOptions({
        roster,
        memberOptions,
        teamId: null,
        currentId: delegateId,
        kindFilter: 'agent',
      }),
    [roster, memberOptions, delegateId],
  );
  if (node.kind !== 'task' || (agents.length === 0 && delegateId === null)) return null;
  return (
    <PlanFieldRow label="Delegate">
      <ActorPicker
        options={agents}
        value={delegateId}
        placeholder="Hand to agent"
        clearLabel="No delegate"
        ariaLabel="Delegate"
        idleText="No agents"
        disabled={!canEdit}
        triggerVariant="ghost"
        triggerClassName={FIELD_TRIGGER}
        onChange={(value) => {
          setField({ delegateId: value });
        }}
      />
    </PlanFieldRow>
  );
}

/** The team a node goes to, then the human owner/lead/assignee and optional task delegate. */
export function PlanAssignmentFields(props: PlanAssignmentFieldsProps): JSX.Element {
  const { node, roster, memberOptions, canEdit, setField } = props;
  const person = personField(node.kind);
  const withTeam = carriesTeam(node.kind);
  const teamId = withTeam ? (node.fields.teamId ?? null) : null;
  const currentId = person ? (node.fields[person.key] ?? null) : null;
  const people = useMemo(
    () => rosterPersonOptions({ roster, memberOptions, teamId, currentId, kindFilter: 'human' }),
    [roster, memberOptions, teamId, currentId],
  );
  return (
    <>
      {withTeam ? (
        <TeamField roster={roster} teamId={teamId} canEdit={canEdit} setField={setField} />
      ) : null}
      {person ? (
        <PlanFieldRow label={person.label}>
          <ActorPicker
            options={people}
            value={currentId}
            placeholder={person.placeholder}
            clearLabel={person.clearLabel}
            ariaLabel={person.label}
            idleText="Nobody on this team"
            disabled={!canEdit}
            triggerVariant="ghost"
            triggerClassName={FIELD_TRIGGER}
            onChange={(value) => {
              setField({ [person.key]: value });
            }}
          />
        </PlanFieldRow>
      ) : null}
      <DelegateField
        node={node}
        roster={roster}
        memberOptions={memberOptions}
        canEdit={canEdit}
        setField={setField}
      />
    </>
  );
}
