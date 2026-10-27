import { describe, expect, it, vi } from 'vitest';

import { discoverWorkspace } from '../../../src/services/notion-workspace/discovery';
import { InMemoryNotionWorkspace } from '@docket/connections/notion/adapters/notion-workspace-in-memory';
import { workspaceSource } from '../../../../../domains/connections/tests/notion-workspace-fixtures';

describe('Notion workspace discovery service', () => {
  it('retains a known but unlisted source and scopes all binding facts to the requested integration', async () => {
    const reader = new InMemoryNotionWorkspace({
      workspaceId: 'workspace_one',
      sources: [workspaceSource()],
    });
    const loadContext = vi.fn(async () => ({
      organizationId: 'org_one',
      integrationId: 'integration_one',
      expectedWorkspaceId: 'workspace_one',
      bindings: [
        {
          entityType: 'task' as const,
          entityId: 'task_one',
          sourceId: 'source_lost',
          pageId: 'page_one',
          origin: 'linked' as const,
        },
      ],
    }));
    const result = await discoverWorkspace(
      { organizationId: 'org_one', integrationId: 'integration_one', actorId: 'actor_one' },
      {
        loadContext,
        buildReader: async () => reader,
        now: () => new Date('2026-10-27T12:00:00.000Z'),
      },
    );
    expect(loadContext).toHaveBeenCalledWith({
      organizationId: 'org_one',
      integrationId: 'integration_one',
      actorId: 'actor_one',
    });
    expect(result.sources).toContainEqual(
      expect.objectContaining({ sourceId: 'source_lost', access: 'unavailable' }),
    );
    expect(result.bindings).toHaveLength(1);
    expect(result.sourceDiscovery).toBe('complete');
    expect(result.bindingDiscovery).toBe('complete');
  });

  it('deduplicates provider UUID spellings before reading and classifying legacy sources', async () => {
    const canonical = 'abcdef01-2345-6789-abcd-ef0123456789';
    const reader = new InMemoryNotionWorkspace({
      workspaceId: 'workspace_one',
      sources: [workspaceSource(canonical)],
    });
    const read = vi.spyOn(reader, 'discoverSource');
    const result = await discoverWorkspace(
      { organizationId: 'org_one', integrationId: 'integration_one', actorId: 'actor_one' },
      {
        loadContext: async () => ({
          organizationId: 'org_one',
          integrationId: 'integration_one',
          expectedWorkspaceId: 'workspace_one',
          bindings: [
            {
              entityType: 'task',
              entityId: 'task_one',
              sourceId: canonical.replaceAll('-', '').toUpperCase(),
              pageId: 'page_one',
              origin: 'linked',
            },
          ],
        }),
        buildReader: async () => reader,
        now: () => new Date(),
      },
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.candidateKinds).toContain('task');
  });

  it.each([true, false])(
    'retains search integrity gaps without rejecting normal continuation (gaps=%s)',
    async (hasGaps) => {
      const reader = new InMemoryNotionWorkspace({ workspaceId: 'workspace_one', sources: [] });
      vi.spyOn(reader, 'listSources')
        .mockResolvedValueOnce({ state: 'partial', items: [], nextCursor: 'next', hasGaps })
        .mockResolvedValueOnce({ state: 'complete', items: [], nextCursor: null, hasGaps: false });
      const result = await discoverWorkspace(
        { organizationId: 'org_one', integrationId: 'integration_one', actorId: 'actor_one' },
        {
          loadContext: async () => ({
            organizationId: 'org_one',
            integrationId: 'integration_one',
            expectedWorkspaceId: 'workspace_one',
            bindings: [],
          }),
          buildReader: async () => reader,
          now: () => new Date(),
        },
      );
      expect(result.sourceDiscovery).toBe(hasGaps ? 'partial' : 'complete');
    },
  );

  it('rejects a mismatched provider identity before reading work content', async () => {
    const reader = new InMemoryNotionWorkspace({ workspaceId: 'wrong_workspace', sources: [] });
    const list = vi.spyOn(reader, 'listSources');
    await expect(
      discoverWorkspace(
        { organizationId: 'org_one', integrationId: 'integration_one', actorId: 'actor_one' },
        {
          loadContext: async () => ({
            organizationId: 'org_one',
            integrationId: 'integration_one',
            expectedWorkspaceId: 'workspace_one',
            bindings: [],
          }),
          buildReader: async () => reader,
          now: () => new Date(),
        },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'conflict' });
    expect(list).not.toHaveBeenCalled();
  });

  it('does not allow a context loader to return another tenant', async () => {
    const buildReader = vi.fn();
    await expect(
      discoverWorkspace(
        { organizationId: 'org_one', integrationId: 'integration_one', actorId: 'actor_one' },
        {
          loadContext: async () => ({
            organizationId: 'foreign_org',
            integrationId: 'integration_one',
            expectedWorkspaceId: null,
            bindings: [],
          }),
          buildReader,
          now: () => new Date(),
        },
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(buildReader).not.toHaveBeenCalled();
  });
});
