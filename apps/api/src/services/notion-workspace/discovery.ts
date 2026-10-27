/** Read-only discovery orchestration. This module never provisions, syncs, or applies a manifest. */
import { InMemoryNotionWorkspace } from '@docket/connections/notion/adapters/notion-workspace-in-memory';
import { NotionWorkspaceClient } from '@docket/connections/notion/adapters/notion-workspace-sdk';
import {
  NotionWorkspaceSnapshot,
  NotionWorkspaceBinding,
  NotionWorkspaceSourceRef,
  type NotionWorkspaceSource,
} from '@docket/connections/notion/workspace/contract';
import type { NotionWorkspacePort } from '@docket/connections/notion/workspace/port';

import { AuthError, ConflictError, NotFoundError } from '../../error';
import { env } from '../../env';
import { resolveConnectorToken } from '../../routes/integration-provider';
import {
  loadNotionDiscoveryContext,
  type NotionDiscoveryContext,
  type NotionDiscoveryInput,
} from './discovery-context';

/** Injectable read-only dependencies keep tests independent from OAuth and provider accounts. */
export interface NotionDiscoveryDependencies {
  readonly loadContext: (input: NotionDiscoveryInput) => Promise<NotionDiscoveryContext>;
  readonly buildReader: (context: NotionDiscoveryContext) => Promise<NotionWorkspacePort>;
  readonly now: () => Date;
}

/** Select one credential explicitly; failed live authentication never falls back to local data. */
async function buildReader(context: NotionDiscoveryContext): Promise<NotionWorkspacePort> {
  if (env.APP_MODE === 'local' || env.APP_MODE === 'test')
    return new InMemoryNotionWorkspace({
      workspaceId: context.expectedWorkspaceId ?? `local:${context.integrationId}`,
      sources: [],
    });
  const result = await resolveConnectorToken(
    context.credentialOwnerId ?? null,
    'notion',
    context.externalAccountId,
  );
  if (!result.ok || result.token === 'mock')
    throw new AuthError('Reconnect Notion before reviewing adoption');
  return new NotionWorkspaceClient(result.token);
}

const defaultDependencies: NotionDiscoveryDependencies = {
  loadContext: loadNotionDiscoveryContext,
  buildReader,
  now: () => new Date(),
};

/** Normalize legacy and provider ID spellings before deduplication or provenance comparisons. */
function normalizeContext(context: NotionDiscoveryContext): NotionDiscoveryContext {
  return {
    ...context,
    bindings: context.bindings.map((binding) => NotionWorkspaceBinding.parse(binding)),
    knownSources:
      context.knownSources?.map((source) => ({
        ...source,
        sourceId: NotionWorkspaceSourceRef.shape.sourceId.parse(source.sourceId),
      })) ?? [],
  };
}

/** Enumerate bounded source candidates, retaining incomplete search state and known sources. */
async function sourceIdentities(
  reader: NotionWorkspacePort,
  context: NotionDiscoveryContext,
): Promise<{ ids: string[]; state: 'complete' | 'partial' | 'unavailable' }> {
  const ids = new Set<string>();
  let cursor: string | undefined;
  let state: 'complete' | 'partial' | 'unavailable' = 'partial';
  const visited = new Set<string>();
  let hasGaps = false;
  for (let page = 0; page < 10; page++) {
    const result = await reader.listSources(cursor);
    result.items.forEach((source) => ids.add(source.sourceId));
    state = result.state;
    hasGaps ||= result.hasGaps;
    if (!result.nextCursor || visited.has(result.nextCursor) || ids.size >= 25) break;
    visited.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  context.bindings.forEach((binding) => ids.add(binding.sourceId));
  context.knownSources?.forEach((source) => ids.add(source.sourceId));
  if (ids.size > 25 || hasGaps) state = 'partial';
  return { ids: [...ids].slice(0, 25), state };
}

/**
 * Discover source facts within a verified tenant and provider workspace, leaving Notion unchanged.
 *
 * @param input - Manager and selected organization/integration identity.
 * @param dependencies - Read-only seams for isolated behavioral tests.
 * @returns An explicitly complete or incomplete snapshot, without any activation capability.
 * @throws When access is denied, a provider identity differs, or the provider cannot be read.
 */
export async function discoverWorkspace(
  input: NotionDiscoveryInput,
  dependencies: NotionDiscoveryDependencies = defaultDependencies,
): Promise<NotionWorkspaceSnapshot> {
  const context = normalizeContext(await dependencies.loadContext(input));
  if (
    context.organizationId !== input.organizationId ||
    context.integrationId !== input.integrationId
  )
    throw new NotFoundError('Integration not found');
  const reader = await dependencies.buildReader(context);
  const identity = await reader.identifyWorkspace();
  const workspaceId = NotionWorkspaceSnapshot.shape.workspaceId.parse(identity.workspaceId);
  const expectedWorkspaceId = NotionWorkspaceSnapshot.shape.workspaceId.parse(
    context.expectedWorkspaceId,
  );
  if (expectedWorkspaceId && workspaceId !== expectedWorkspaceId)
    throw new ConflictError('Review the selected Notion workspace');
  const discovered = await sourceIdentities(reader, context);
  const sources: NotionWorkspaceSource[] = [];
  for (const sourceId of discovered.ids) {
    const source = await reader.discoverSource(sourceId);
    const knownKinds =
      context.knownSources
        ?.filter((known) => known.sourceId === sourceId)
        .map((known) => known.entityType) ?? [];
    const kinds = new Set([
      ...source.candidateKinds,
      ...context.bindings
        .filter((binding) => binding.sourceId === sourceId)
        .map((binding) => binding.entityType),
      ...knownKinds,
    ]);
    sources.push({ ...source, candidateKinds: [...kinds] });
  }
  return NotionWorkspaceSnapshot.parse({
    version: 1,
    organizationId: input.organizationId,
    integrationId: input.integrationId,
    workspaceId,
    capturedAt: dependencies.now().toISOString(),
    sourceDiscovery: sources.some((source) => source.access === 'pending')
      ? 'partial'
      : discovered.state,
    bindingDiscovery: context.bindingDiscovery ?? 'complete',
    sources,
    bindings: context.bindings,
  });
}
