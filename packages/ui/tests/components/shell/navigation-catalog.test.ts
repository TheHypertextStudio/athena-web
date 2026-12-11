import { describe, expect, it } from 'vitest';

import {
  RAIL_DESTINATION_IDS,
  resolveNavigationCatalog,
  selectRailDestinations,
} from '../../../src/components/shell/navigation-catalog';

describe('navigation catalog', () => {
  it.each([true, false])(
    'offers work definitions as a workspace destination (personal=%s)',
    (personalWorkspace) => {
      const catalog = resolveNavigationCatalog({
        activeOrgId: 'ORG00000000000000000000001',
        activeWorkspaceKey: 'work-templates',
        personalWorkspace,
        vocabulary: {
          initiatives: 'Initiatives',
          programs: 'Programs',
          projects: 'Projects',
          cycles: 'Cycles',
          teams: 'Teams',
        },
      });
      expect(catalog.find(({ id }) => id === 'workspace:work-templates')).toMatchObject({
        active: true,
        disabled: false,
        label: 'Work templates',
        group: 'workspace',
        moreGroup: 'workspace',
        rail: false,
      });
    },
  );

  it('keeps the daily rail in its fixed product order', () => {
    expect(RAIL_DESTINATION_IDS).toEqual([
      'home:today',
      'workspace:my-work',
      'home:calendar',
      'home:inbox',
      'home:search',
      'home:athena',
    ]);
  });

  it('keeps secondary destinations in the full catalog', () => {
    const catalog = resolveNavigationCatalog({
      activeHomeKey: 'today',
      activeWorkspaceKey: 'projects',
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: false,
      vocabulary: {
        initiatives: 'Initiatives',
        programs: 'Programs',
        projects: 'Projects',
        cycles: 'Cycles',
        teams: 'Teams',
      },
    });

    expect(catalog.filter((destination) => !destination.rail).map(({ id }) => id)).toContain(
      'workspace:projects',
    );
    expect(catalog.find((destination) => destination.id === 'workspace:projects')).toMatchObject({
      active: true,
      label: 'Projects',
    });
  });

  it('leaves out the home destinations the host hides', () => {
    const vocabulary = {
      initiatives: 'Initiatives',
      programs: 'Programs',
      projects: 'Projects',
      cycles: 'Cycles',
      teams: 'Teams',
    };
    const shown = resolveNavigationCatalog({
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: false,
      vocabulary,
    });
    const hidden = resolveNavigationCatalog({
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: false,
      vocabulary,
      hiddenHomeKeys: ['drafts'],
    });

    expect(shown.map(({ id }) => id)).toContain('home:drafts');
    expect(hidden.map(({ id }) => id)).not.toContain('home:drafts');
    // Hiding a home key never reaches into the workspace group.
    expect(hidden.map(({ id }) => id)).toContain('workspace:projects');
  });

  it("follows the person's sidebar customization but keeps required destinations", () => {
    const catalog = resolveNavigationCatalog({
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: false,
      vocabulary: {
        initiatives: 'Initiatives',
        programs: 'Programs',
        projects: 'Projects',
        cycles: 'Cycles',
        teams: 'Teams',
      },
      customization: {
        hidden: ['workspace:graph', 'workspace:settings', 'home:today', 'workspace:unknown'],
        order: ['workspace:projects', 'workspace:initiatives', 'workspace:retired'],
      },
    });
    const ids = catalog.map(({ id }) => id);
    const workspace = catalog.filter(({ group }) => group === 'workspace').map(({ id }) => id);

    expect(ids).not.toContain('workspace:graph');
    expect(ids).toContain('workspace:settings');
    expect(ids).toContain('home:today');
    expect(workspace.slice(0, 2)).toEqual(['workspace:projects', 'workspace:initiatives']);
    // Unlisted destinations keep product order after the person's picks.
    expect(workspace.indexOf('workspace:my-work')).toBeLessThan(
      workspace.indexOf('workspace:triage'),
    );
  });

  it('selects rail destinations in the product order rather than sidebar order', () => {
    const catalog = resolveNavigationCatalog({
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: false,
      vocabulary: {
        initiatives: 'Initiatives',
        programs: 'Programs',
        projects: 'Projects',
        cycles: 'Cycles',
        teams: 'Teams',
      },
    });

    expect(selectRailDestinations(catalog).map(({ id }) => id)).toEqual(RAIL_DESTINATION_IDS);
  });

  it('removes shared-workspace destinations from the personal catalog', () => {
    const catalog = resolveNavigationCatalog({
      activeOrgId: 'ORG00000000000000000000001',
      personalWorkspace: true,
      vocabulary: {
        initiatives: 'Initiatives',
        programs: 'Programs',
        projects: 'Projects',
        cycles: 'Cycles',
        teams: 'Teams',
      },
    });

    expect(catalog.map(({ id }) => id)).not.toContain('workspace:teams');
    expect(catalog.map(({ id }) => id)).toContain('workspace:people');
  });

  it('keeps workspace labels but disables them until context resolves', () => {
    const catalog = resolveNavigationCatalog({
      activeOrgId: null,
      personalWorkspace: false,
      vocabulary: {
        initiatives: 'Initiatives',
        programs: 'Programs',
        projects: 'Projects',
        cycles: 'Cycles',
        teams: 'Teams',
      },
    });

    expect(catalog.find((destination) => destination.id === 'workspace:projects')).toMatchObject({
      label: 'Projects',
      disabled: true,
    });
  });
});
