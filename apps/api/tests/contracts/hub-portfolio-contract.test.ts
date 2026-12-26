import { describe, expect, it } from 'vitest';

import { HubPortfolioOut } from '../../src/contracts/hub';

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const PROG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB0';
const PROJ_ID = '01ARZ3NDEKTSV4RRFFQ69G5FD0';
const INIT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FE0';

describe('HubPortfolioOut enrichment contract', () => {
  it('defaults initiatives, task progress, agent counts, and program activeTaskCount', () => {
    const parsed = HubPortfolioOut.parse({
      swimlanes: [
        {
          organization: { id: ORG_ID, name: 'Acme', slug: 'acme' },
          programs: [
            {
              program: { id: PROG_ID, organizationId: ORG_ID, name: 'Ops', status: 'active' },
              projects: [
                {
                  id: PROJ_ID,
                  organizationId: ORG_ID,
                  name: 'Build',
                  status: 'active',
                  milestones: [],
                },
              ],
            },
          ],
          unassigned: [],
        },
      ],
    });
    expect(parsed.initiatives).toEqual([]);
    expect(parsed.swimlanes[0]?.programs[0]?.activeTaskCount).toBe(0);
    expect(parsed.swimlanes[0]?.programs[0]?.projects[0]).toMatchObject({
      completedTaskCount: 0,
      totalTaskCount: 0,
      activeAgentCount: 0,
      pendingApprovalCount: 0,
    });
  });

  it('parses populated initiatives and roll-up counters', () => {
    const parsed = HubPortfolioOut.parse({
      initiatives: [
        {
          id: INIT_ID,
          organizationId: ORG_ID,
          name: 'Launch',
          projectIds: [PROJ_ID],
          programIds: [PROG_ID],
        },
      ],
      swimlanes: [
        {
          organization: { id: ORG_ID, name: 'Acme', slug: 'acme' },
          programs: [
            {
              program: { id: PROG_ID, organizationId: ORG_ID, name: 'Ops', status: 'active' },
              projects: [],
              activeTaskCount: 3,
            },
          ],
          unassigned: [
            {
              id: PROJ_ID,
              organizationId: ORG_ID,
              name: 'Build',
              status: 'active',
              milestones: [],
              completedTaskCount: 2,
              totalTaskCount: 5,
              activeAgentCount: 1,
              pendingApprovalCount: 1,
            },
          ],
        },
      ],
    });
    expect(parsed.initiatives).toHaveLength(1);
    expect(parsed.swimlanes[0]?.programs[0]?.activeTaskCount).toBe(3);
    expect(parsed.swimlanes[0]?.unassigned[0]).toMatchObject({
      completedTaskCount: 2,
      totalTaskCount: 5,
      activeAgentCount: 1,
      pendingApprovalCount: 1,
    });
  });
});
