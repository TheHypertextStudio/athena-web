import type {
  NotionWorkspacePolicy,
  NotionWorkspaceSnapshot,
  NotionWorkspaceSource,
} from '../src/notion/workspace/contract';

/** A synthetic source; no reference-workspace identifiers or content belong in fixtures. */
export function workspaceSource(
  sourceId = 'source_tasks',
  overrides: Partial<NotionWorkspaceSource> = {},
): NotionWorkspaceSource {
  return {
    sourceId,
    databaseId: `database_${sourceId}`,
    title: 'Work',
    candidateKinds: ['task'],
    access: 'available',
    schemaState: 'complete',
    properties: [
      { id: 'title', name: 'Name', type: 'title', readOnly: false, relation: null, options: [] },
    ],
    records: { state: 'complete', items: [], nextCursor: null },
    views: { state: 'complete', items: [], nextCursor: null },
    templates: { state: 'complete', items: [], nextCursor: null },
    layout: 'unsupported',
    ...overrides,
  };
}

/** A complete, explicitly scoped synthetic discovery snapshot. */
export function workspaceSnapshot(
  overrides: Partial<NotionWorkspaceSnapshot> = {},
): NotionWorkspaceSnapshot {
  return {
    version: 1,
    organizationId: 'org_one',
    integrationId: 'integration_one',
    workspaceId: 'workspace_one',
    capturedAt: '2026-10-27T12:00:00.000Z',
    sourceDiscovery: 'complete',
    bindingDiscovery: 'complete',
    sources: [workspaceSource()],
    bindings: [],
    ...overrides,
  };
}

/** Reviewed planning inputs; these inputs do not authorize a provider mutation. */
export function workspacePolicy(
  overrides: Partial<NotionWorkspacePolicy> = {},
): NotionWorkspacePolicy {
  return {
    revision: 1,
    homePageId: 'home_one',
    audience: { description: 'Shared operating work', reviewedBy: 'actor_one' },
    selections: [
      { entityType: 'task', sourceIds: ['source_tasks'], primarySourceId: 'source_tasks' },
    ],
    canonicalPages: [],
    ...overrides,
  };
}
