/**
 * Unit tests for the pure picker option-sourcing mappers.
 *
 * @remarks
 * These mappers translate the org's DTOs and the bounded enums into the {@link PickerOption}
 * arrays the composers + property panels consume. They are pure (no React tree, no RPC), so they
 * are pinned directly: the ids reported back, the human labels, the agent-vs-human tagging, and
 * the enum ordering all matter because the composers thread `option.value` straight into the
 * create DTOs.
 *
 * Fixtures parse through the shared DTO schemas so the tests exercise the same branded shapes the
 * app receives from the API, without carrying local parallel DTO assertions.
 */
import { AgentOut } from '@docket/athena/agent-contract';
import { CycleOut, defaultCycleName } from '@docket/work/cycle-contract';
import { EntityDisplayOut } from '@docket/work/entity-display-contract';
import { InitiativeOut } from '@docket/work/initiative-contract';
import { LabelOut } from '@docket/work/label-contract';
import { MemberOut } from '@docket/identity-access/member-contract';
import { ProgramOut } from '@docket/work/program-contract';
import { ProjectOut } from '../../src/lib/contracts/project';
import { describe, expect, it } from 'vitest';

import { formatWindow } from '../../src/components/cycles/format-window';
import {
  actorOptions,
  memberActorOptions,
  cycleOptions,
  enumOptions,
  HEALTH_OPTIONS,
  initiativeOptions,
  labelOptions,
  PRIORITY_OPTIONS,
  programOptions,
  projectOptions,
} from '../../src/components/pickers/options';

const IDS = {
  org: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  ada: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
  bot: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
  suspended: '01ARZ3NDEKTSV4RRFFQ69G5FB7',
  lonelyBot: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
  agent: '01ARZ3NDEKTSV4RRFFQ69G5FAZ',
  project: '01ARZ3NDEKTSV4RRFFQ69G5FB0',
  program: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
  initiative: '01ARZ3NDEKTSV4RRFFQ69G5FB2',
  cycleNamed: '01ARZ3NDEKTSV4RRFFQ69G5FB3',
  cycleUnnamed: '01ARZ3NDEKTSV4RRFFQ69G5FB4',
  team: '01ARZ3NDEKTSV4RRFFQ69G5FB5',
  label: '01ARZ3NDEKTSV4RRFFQ69G5FB6',
} as const;

const CREATED_AT = '2026-07-06T00:00:00.000Z';

/** Build a member fixture through the shared DTO schema. */
function member(
  actorId: string,
  displayName: string,
  status: MemberOut['status'] = 'active',
): MemberOut {
  return MemberOut.parse({
    actorId,
    organizationId: IDS.org,
    displayName,
    avatar: null,
    status,
    roleId: null,
    userId: null,
    createdAt: CREATED_AT,
  });
}

/** Build an agent fixture through the shared DTO schema. */
function agent(actorId: string): AgentOut {
  return AgentOut.parse({
    id: IDS.agent,
    organizationId: IDS.org,
    actorId,
    connection: null,
    approvalPolicy: 'autonomous',
    accountableOwnerId: null,
    guidance: null,
    approvalRouting: null,
    createdAt: CREATED_AT,
  });
}

describe('picker option mappers', () => {
  it('maps members to actor options keyed by actor id', () => {
    const options = actorOptions([member(IDS.ada, 'Ada Lovelace')]);
    expect(options).toHaveLength(1);
    const [option] = options;
    expect(option).toMatchObject({ value: IDS.ada, label: 'Ada Lovelace' });
    expect(option?.icon).toBeDefined();
  });

  it('lets a picker find a person by their @handle', () => {
    const [option] = actorOptions([
      { ...member(IDS.ada, 'Ada Lovelace'), handle: 'ada.bsky.social' },
    ]);
    expect(option?.keywords).toEqual(['@ada.bsky.social']);
    const [plain] = memberActorOptions([member(IDS.ada, 'Ada Lovelace')]);
    expect(plain?.keywords).toEqual([]);
  });

  it('omits suspended people from assignable actor options', () => {
    const options = actorOptions([
      member(IDS.ada, 'Ada Lovelace'),
      member(IDS.suspended, 'Suspended Person', 'suspended'),
    ]);

    expect(options.map(({ value }) => value)).toEqual([IDS.ada]);
  });

  it('tags an actor as an agent when it appears in the agents list', () => {
    const [option] = actorOptions([member(IDS.bot, 'Triage Bot')], [agent(IDS.bot)]);
    // The icon is an ActorAvatar; agent-ness is carried via its `kind` prop.
    expect(option?.value).toBe(IDS.bot);
    const icon = option?.icon as { props?: { kind?: string } };
    expect(icon.props?.kind).toBe('agent');
  });

  it('includes an agent with no naming member row as a selectable "Agent" option', () => {
    const options = actorOptions([], [agent(IDS.lonelyBot)]);
    expect(options).toEqual([expect.objectContaining({ value: IDS.lonelyBot, label: 'Agent' })]);
  });

  it('maps entity DTOs to {value:id, label:name} options', () => {
    const project = ProjectOut.parse({
      id: IDS.project,
      organizationId: IDS.org,
      name: 'Apollo',
      description: null,
      status: 'active',
      priority: 'none',
      health: null,
      leadId: null,
      teamId: null,
      programId: null,
      startDate: null,
      startDateResolution: null,
      startDateFiscalYearStartMonth: null,
      targetDate: null,
      targetDateResolution: null,
      targetDateFiscalYearStartMonth: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    const program = ProgramOut.parse({
      id: IDS.program,
      organizationId: IDS.org,
      name: 'Platform',
      summary: null,
      description: null,
      ownerId: null,
      status: 'active',
      health: null,
      visibility: 'private',
      createdAt: CREATED_AT,
    });
    const initiative = InitiativeOut.parse({
      id: IDS.initiative,
      organizationId: IDS.org,
      name: 'Q3',
      description: null,
      summary: null,
      ownerId: null,
      status: 'active',
      priority: 'none',
      updateCadence: 'monthly',
      targetDate: null,
      targetDateResolution: null,
      targetDateFiscalYearStartMonth: null,
      health: null,
      createdAt: CREATED_AT,
    });
    expect(projectOptions([project])).toEqual([
      expect.objectContaining({ value: IDS.project, label: 'Apollo', icon: expect.anything() }),
    ]);
    expect(programOptions([program])).toEqual([
      expect.objectContaining({ value: IDS.program, label: 'Platform', icon: expect.anything() }),
    ]);
    expect(initiativeOptions([initiative])).toEqual([
      expect.objectContaining({ value: IDS.initiative, label: 'Q3', icon: expect.anything() }),
    ]);
  });

  it('carries configured Project and Initiative glyphs into picker options', () => {
    const project = ProjectOut.parse({
      id: IDS.project,
      organizationId: IDS.org,
      name: 'Apollo',
      description: null,
      status: 'active',
      priority: 'none',
      health: null,
      leadId: null,
      teamId: null,
      programId: null,
      startDate: null,
      startDateResolution: null,
      startDateFiscalYearStartMonth: null,
      targetDate: null,
      targetDateResolution: null,
      targetDateFiscalYearStartMonth: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    const initiative = InitiativeOut.parse({
      id: IDS.initiative,
      organizationId: IDS.org,
      name: 'Q3',
      description: null,
      summary: null,
      ownerId: null,
      status: 'active',
      priority: 'none',
      updateCadence: 'monthly',
      targetDate: null,
      targetDateResolution: null,
      targetDateFiscalYearStartMonth: null,
      health: null,
      createdAt: CREATED_AT,
    });
    const projectDisplay = EntityDisplayOut.parse({
      subjectType: 'project',
      subjectId: IDS.project,
      glyph: { kind: 'symbol', name: 'rocket' },
      iconKey: 'rocket',
      colorKey: 'orange',
      customColor: null,
      coverImage: null,
      customized: true,
    });
    const initiativeDisplay = EntityDisplayOut.parse({
      subjectType: 'initiative',
      subjectId: IDS.initiative,
      glyph: { kind: 'symbol', name: 'campaign' },
      iconKey: 'campaign',
      colorKey: 'teal',
      customColor: '#0f766e',
      coverImage: null,
      customized: true,
    });

    const projectIcon = projectOptions([project], [projectDisplay])[0]?.icon as {
      props?: { glyph?: unknown; colorKey?: string; customColor?: string | null; size?: number };
    };
    const initiativeIcon = initiativeOptions([initiative], [initiativeDisplay])[0]?.icon as {
      props?: { glyph?: unknown; colorKey?: string; customColor?: string | null; size?: number };
    };
    expect(projectIcon.props).toMatchObject({
      glyph: { kind: 'symbol', name: 'rocket' },
      colorKey: 'orange',
      customColor: null,
      size: 20,
    });
    expect(initiativeIcon.props).toMatchObject({
      glyph: { kind: 'symbol', name: 'campaign' },
      colorKey: 'teal',
      customColor: '#0f766e',
      size: 20,
    });
  });

  it('labels a cycle by its displayName, never its auto-roll number', () => {
    const named = CycleOut.parse({
      id: IDS.cycleNamed,
      organizationId: IDS.org,
      teamId: IDS.team,
      number: 1000004,
      name: 'Launch',
      displayName: 'Launch',
      startsAt: '2026-07-06',
      endsAt: '2026-07-20',
      status: 'active',
      createdAt: CREATED_AT,
    });
    const unnamed = CycleOut.parse({
      id: IDS.cycleUnnamed,
      organizationId: IDS.org,
      teamId: IDS.team,
      number: 1000007,
      name: null,
      displayName: defaultCycleName('2026-07-20', '2026-08-03'),
      startsAt: '2026-07-20',
      endsAt: '2026-08-03',
      status: 'active',
      createdAt: CREATED_AT,
    });
    const options = cycleOptions([named, unnamed], formatWindow);
    expect(options).toMatchObject([
      { value: IDS.cycleNamed, label: 'Launch' },
      { value: IDS.cycleUnnamed, label: 'Jul 20 – Aug 3' },
    ]);
    // The epoch-anchored auto-roll number never reaches a label.
    expect(options.some((o) => /\d{5,}/.test(o.label))).toBe(false);
  });

  it('maps labels to options carrying their color swatch as the icon', () => {
    const label = LabelOut.parse({
      id: IDS.label,
      organizationId: IDS.org,
      name: 'Bug',
      color: '#ef4444',
      group: null,
      teamId: null,
      createdAt: CREATED_AT,
    });
    const [option] = labelOptions([label]);
    expect(option).toMatchObject({ value: IDS.label, label: 'Bug' });
    expect(option?.icon).toBeDefined();
  });

  it('orders priority options most-pressing first, ending with No priority', () => {
    expect(PRIORITY_OPTIONS.map((o) => o.value)).toEqual([
      'urgent',
      'high',
      'medium',
      'low',
      'none',
    ]);
  });

  it('orders health options best to worst', () => {
    expect(HEALTH_OPTIONS.map((o) => o.value)).toEqual(['on_track', 'at_risk', 'off_track']);
    expect(HEALTH_OPTIONS.map((o) => o.label)).toEqual(['On track', 'At risk', 'Off track']);
  });

  it('builds enum options from an ordered literal list and a label map', () => {
    const options = enumOptions(['active', 'paused'] as const, {
      active: 'Active',
      paused: 'Paused',
    });
    expect(options).toEqual([
      { value: 'active', label: 'Active' },
      { value: 'paused', label: 'Paused' },
    ]);
  });
});
