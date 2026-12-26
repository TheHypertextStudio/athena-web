import { describe, expect, it } from 'vitest';

import { resolveLandingPath } from '../../src/lib/resolve-landing-path';

const ORG_A = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const ORG_B = '01ARZ3NDEKTSV4RRFFQ69G5FB0';

describe('resolveLandingPath', () => {
  it('defaults to /today when unset or set to hub', () => {
    expect(
      resolveLandingPath({
        landing: undefined,
        lastOrgId: ORG_A,
        accessibleOrgIds: new Set([ORG_A]),
      }),
    ).toBe('/today');
    expect(
      resolveLandingPath({
        landing: 'hub',
        lastOrgId: ORG_A,
        accessibleOrgIds: new Set([ORG_A]),
      }),
    ).toBe('/today');
  });

  it('redirects to last-used workspace when landing is last and the org is accessible', () => {
    expect(
      resolveLandingPath({
        landing: 'last',
        lastOrgId: ORG_B,
        accessibleOrgIds: new Set([ORG_A, ORG_B]),
      }),
    ).toBe(`/orgs/${ORG_B}/my-work`);
  });

  it('falls back to /today when last or pinned org is missing or inaccessible', () => {
    expect(
      resolveLandingPath({
        landing: 'last',
        lastOrgId: 'foreign-org',
        accessibleOrgIds: new Set([ORG_A]),
      }),
    ).toBe('/today');
    expect(
      resolveLandingPath({
        landing: { orgId: 'foreign-org' },
        lastOrgId: ORG_A,
        accessibleOrgIds: new Set([ORG_A]),
      }),
    ).toBe('/today');
  });

  it('redirects to pinned org when accessible', () => {
    expect(
      resolveLandingPath({
        landing: { orgId: ORG_A },
        lastOrgId: ORG_B,
        accessibleOrgIds: new Set([ORG_A, ORG_B]),
      }),
    ).toBe(`/orgs/${ORG_A}/my-work`);
  });
});
