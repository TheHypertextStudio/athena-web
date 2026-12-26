import { assertDefined } from '@docket/test-utils';
import {
  HubInitiativeSummary,
  HubPortfolioSwimlane,
  HubProjectBar,
} from '../../src/lib/contracts/hub';
import { describe, expect, it } from 'vitest';

import {
  buildHubTimelineCatalog,
  buildHubTimelineView,
} from '../../src/components/portfolio/hub-timeline-catalog';

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const PROG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB0';
const OTHER_PROG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB1';
const PROJ_ID = '01ARZ3NDEKTSV4RRFFQ69G5FD0';
const OTHER_PROJ_ID = '01ARZ3NDEKTSV4RRFFQ69G5FD1';
const INIT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FE0';

describe('Hub timeline interaction policy', () => {
  it('keeps cross-workspace Project identity without exposing writes or drag', () => {
    const bar = HubProjectBar.parse({
      id: PROJ_ID,
      organizationId: ORG_ID,
      name: 'Cross-workspace Project',
      status: 'started',
      health: 'on_track',
      startDate: '2026-08-01',
      targetDate: '2026-08-31',
      milestones: [],
    });

    expect(buildHubTimelineCatalog().interaction({ bar, programName: null })).toEqual({
      object: {
        kind: 'project',
        id: bar.id,
        organizationId: bar.organizationId,
        title: bar.name,
      },
      dragDisabled: true,
      actionScope: 'reference',
    });
  });

  it('computes progress from task counts and renders live agent and approval badges', () => {
    const bar = HubProjectBar.parse({
      id: PROJ_ID,
      organizationId: ORG_ID,
      name: 'Tracked Project',
      status: 'active',
      health: 'at_risk',
      startDate: '2026-08-01',
      targetDate: '2026-08-31',
      milestones: [],
      completedTaskCount: 3,
      totalTaskCount: 4,
      activeAgentCount: 2,
      pendingApprovalCount: 1,
    });
    const emptyBar = HubProjectBar.parse({
      id: OTHER_PROJ_ID,
      organizationId: ORG_ID,
      name: 'Empty Project',
      status: 'planned',
      milestones: [],
      completedTaskCount: 0,
      totalTaskCount: 0,
    });

    const catalog = buildHubTimelineCatalog();
    expect(catalog.progress({ kind: 'project', bar, programName: null })).toBe(0.75);
    expect(catalog.progress({ kind: 'project', bar: emptyBar, programName: null })).toBeNull();
    expect(catalog.badges?.({ kind: 'project', bar, programName: null })).toEqual([
      { id: `${PROJ_ID}:approvals`, label: '1 approval', tone: 'critical' },
      { id: `${PROJ_ID}:agents`, label: '2 agents', tone: 'active' },
    ]);
  });

  it('keeps active zero-Project Programs visible as ongoing rows and dims non-matching rows when spotlighting an Initiative', () => {
    const swimlane = HubPortfolioSwimlane.parse({
      organization: { id: ORG_ID, name: 'Acme', slug: 'acme' },
      programs: [
        {
          program: {
            id: PROG_ID,
            organizationId: ORG_ID,
            name: 'Ongoing Ops',
            status: 'active',
            health: 'on_track',
          },
          projects: [],
          activeTaskCount: 3,
        },
        {
          program: {
            id: OTHER_PROG_ID,
            organizationId: ORG_ID,
            name: 'Idle Program',
            status: 'active',
          },
          projects: [],
          activeTaskCount: 0,
        },
      ],
      unassigned: [
        {
          id: PROJ_ID,
          organizationId: ORG_ID,
          name: 'Linked Project',
          status: 'active',
          milestones: [],
        },
        {
          id: OTHER_PROJ_ID,
          organizationId: ORG_ID,
          name: 'Other Project',
          status: 'active',
          milestones: [],
        },
      ],
    });
    const initiative = HubInitiativeSummary.parse({
      id: INIT_ID,
      organizationId: ORG_ID,
      name: 'Launch',
      projectIds: [PROJ_ID],
      programIds: [PROG_ID],
    });

    const view = buildHubTimelineView([swimlane], null);
    expect(
      view.rows.map((row) => (row.kind === 'program' ? row.lane.program.name : row.bar.name)),
    ).toEqual(['Linked Project', 'Other Project', 'Ongoing Ops']);

    const catalog = buildHubTimelineCatalog(initiative);
    expect(catalog.emptyLaneLabel?.(assertDefined(view.rows[2]))).toBe('Ongoing · 3 active tasks');
    expect(catalog.dimmed?.(assertDefined(view.rows[0]))).toBe(false);
    expect(catalog.dimmed?.(assertDefined(view.rows[1]))).toBe(true);
    expect(catalog.dimmed?.(assertDefined(view.rows[2]))).toBe(false);
  });
});
