/** Resolve application-proven identities without title matching or an automatic alias writer. */
import type {
  NotionAdoptionManifest,
  NotionWorkspaceBinding,
  NotionWorkspaceIssue,
  NotionWorkspacePolicy,
} from './contract';
import { compareNotionIds } from './identity';

/** Stable identity grouping independent of provider titles. */
function entityKey(binding: Pick<NotionWorkspaceBinding, 'entityType' | 'entityId'>): string {
  return `${binding.entityType}:${binding.entityId}`;
}

/** Group provenance by provider page and report mutually inconsistent domain identities. */
function conflictingPages(
  bindings: readonly NotionWorkspaceBinding[],
  issues: NotionWorkspaceIssue[],
): Set<string> {
  const pages = new Map<string, Set<string>>();
  for (const binding of bindings) {
    const identities = pages.get(binding.pageId) ?? new Set<string>();
    identities.add(`${entityKey(binding)}:${binding.sourceId}`);
    pages.set(binding.pageId, identities);
  }
  const conflicts = new Set<string>();
  for (const [pageId, identities] of pages) {
    if (identities.size < 2) continue;
    conflicts.add(pageId);
    issues.push({ code: 'binding_conflict' });
  }
  return conflicts;
}

/** Group duplicated provenance deterministically, retaining one fact for each source/page pair. */
function groupBindings(
  bindings: readonly NotionWorkspaceBinding[],
): Map<string, NotionWorkspaceBinding[]> {
  const groups = new Map<string, NotionWorkspaceBinding[]>();
  const stable = [...bindings].sort((one, two) =>
    compareNotionIds(
      `${one.pageId}:${one.sourceId}:${one.origin}`,
      `${two.pageId}:${two.sourceId}:${two.origin}`,
    ),
  );
  for (const binding of stable) {
    const group = groups.get(entityKey(binding)) ?? [];
    if (
      !group.some((prior) => prior.pageId === binding.pageId && prior.sourceId === binding.sourceId)
    )
      group.push(binding);
    groups.set(entityKey(binding), group);
  }
  return groups;
}

/** Resolve one entity without allowing ambiguity or contradictory provenance to select a writer. */
function planGroup(
  group: NotionWorkspaceBinding[],
  policy: NotionWorkspacePolicy,
  conflicts: Set<string>,
  issues: NotionWorkspaceIssue[],
): NotionAdoptionManifest['bindings'] {
  const first = group[0];
  if (!first) return [];
  const choice = policy.canonicalPages.find((page) => entityKey(page) === entityKey(first));
  const selected = new Set(
    policy.selections.find((selection) => selection.entityType === first.entityType)?.sourceIds ??
      [],
  );
  const eligible = group.filter((binding) => selected.has(binding.sourceId));
  const canonical =
    choice?.pageId ?? (eligible.length === 1 ? (eligible[0]?.pageId ?? null) : null);
  if (canonical === null)
    issues.push({
      code: 'canonical_page_required',
      entityType: first.entityType,
      entityId: first.entityId,
    });
  const validChoice =
    canonical === null || eligible.some((binding) => binding.pageId === canonical);
  if (!validChoice)
    issues.push({
      code: 'invalid_canonical_page',
      entityType: first.entityType,
      entityId: first.entityId,
    });
  return group.map((binding) => {
    if (!validChoice || canonical === null || conflicts.has(binding.pageId))
      return { ...binding, role: 'candidate' };
    return { ...binding, role: binding.pageId === canonical ? 'canonical' : 'alias' };
  });
}

/** Keep proved identities and require a deliberate canonical choice when multiple pages exist. */
export function adoptionBindings(
  bindings: readonly NotionWorkspaceBinding[],
  policy: NotionWorkspacePolicy,
  issues: NotionWorkspaceIssue[],
): NotionAdoptionManifest['bindings'] {
  const conflicts = conflictingPages(bindings, issues);
  const result = [...groupBindings(bindings).values()].flatMap((group) =>
    planGroup(group, policy, conflicts, issues),
  );
  return result.sort((one, two) =>
    compareNotionIds(`${entityKey(one)}:${one.pageId}`, `${entityKey(two)}:${two.pageId}`),
  );
}
