/** Pure adoption planning; returned operations are proposals and cannot activate a writer. */
import {
  NotionAdoptionManifest,
  NotionWorkspacePolicy,
  NotionWorkspaceSnapshot,
  type NotionWorkspaceIssue,
  type NotionWorkspaceSource,
} from './contract';
import { adoptionBindings } from './adoption-bindings';
import { adoptionFingerprint } from './fingerprint';

/** Keep source absence, lost access and partial reads distinct from an empty complete source. */
function selectedSourceIssues(
  source: NotionWorkspaceSource | undefined,
  sourceId: string,
): NotionWorkspaceIssue[] {
  if (!source) return [{ code: 'unknown_source', sourceId }];
  if (source.access === 'pending') return [{ code: 'discovery_incomplete', sourceId }];
  if (source.access !== 'available') return [{ code: 'source_unavailable', sourceId }];
  if (source.schemaState !== 'complete' || source.records.state !== 'complete')
    return [{ code: 'discovery_incomplete', sourceId }];
  return [];
}

/** Validate explicit source choices without using title similarity as identity evidence. */
function planSources(
  snapshot: NotionWorkspaceSnapshot,
  policy: NotionWorkspacePolicy,
  issues: NotionWorkspaceIssue[],
): NotionAdoptionManifest['proposedChanges'] {
  const changes: NotionAdoptionManifest['proposedChanges'] = [];
  const selectedKinds = new Map<string, string>();
  if (!policy.selections.length) issues.push({ code: 'source_selection_required' });
  for (const selection of policy.selections) {
    if (selection.primarySourceId === null)
      issues.push({ code: 'primary_source_required', entityType: selection.entityType });
    for (const sourceId of selection.sourceIds) {
      const source = snapshot.sources.find((candidate) => candidate.sourceId === sourceId);
      const sourceIssues = selectedSourceIssues(source, sourceId);
      if (
        selectedKinds.has(sourceId) ||
        (source?.candidateKinds.length && !source.candidateKinds.includes(selection.entityType))
      )
        sourceIssues.push({
          code: 'incompatible_source',
          sourceId,
          entityType: selection.entityType,
        });
      selectedKinds.set(sourceId, selection.entityType);
      issues.push(...sourceIssues);
      if (!sourceIssues.length)
        changes.push({
          type: 'adopt_source',
          entityType: selection.entityType,
          sourceId,
          preserveExistingContent: true,
        });
    }
  }
  return changes;
}

/**
 * Prepare a deterministic, read-only source-adoption review from validated discovery facts.
 *
 * @param snapshot - Facts read within one tenant and provider connection.
 * @param policy - Explicit source, canonical-page, home and audience choices.
 * @returns A proposal with activation permanently disabled in this discovery contract.
 * @throws When input facts or planning choices violate their runtime contracts.
 */
export function planNotionAdoption(
  snapshot: NotionWorkspaceSnapshot,
  policy: NotionWorkspacePolicy,
): NotionAdoptionManifest {
  snapshot = NotionWorkspaceSnapshot.parse(snapshot);
  policy = NotionWorkspacePolicy.parse(policy);
  const issues: NotionWorkspaceIssue[] = [];
  if (snapshot.sourceDiscovery !== 'complete' || snapshot.bindingDiscovery !== 'complete')
    issues.push({ code: 'discovery_incomplete' });
  if (!snapshot.workspaceId) issues.push({ code: 'workspace_identity_required' });
  if (!policy.homePageId) issues.push({ code: 'home_required' });
  if (!policy.audience) issues.push({ code: 'audience_required' });
  const proposedChanges = planSources(snapshot, policy, issues);
  const bindings = adoptionBindings(snapshot.bindings, policy, issues);
  return NotionAdoptionManifest.parse({
    version: 1,
    organizationId: snapshot.organizationId,
    integrationId: snapshot.integrationId,
    workspaceId: snapshot.workspaceId,
    revision: policy.revision,
    fingerprint: adoptionFingerprint(snapshot, policy),
    status: issues.length ? 'needs_review' : 'reviewable',
    activation: 'disabled',
    homePageId: policy.homePageId,
    audience: policy.audience,
    selections: policy.selections,
    bindings,
    proposedChanges,
    issues,
  });
}
