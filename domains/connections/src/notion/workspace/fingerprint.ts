/** Canonical hashing for a review proposal, independent of traversal ordering and read time. */
import { createHash } from 'node:crypto';

import type { NotionWorkspacePolicy, NotionWorkspaceSnapshot } from './contract';
import { compareNotionIds } from './identity';

/** Stable JSON encoding; inputs have already passed the discovery runtime schemas. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([one], [two]) => compareNotionIds(one, two))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Bind a proposal to its facts and choices without making capture time an approval revision. */
export function adoptionFingerprint(
  snapshot: NotionWorkspaceSnapshot,
  policy: NotionWorkspacePolicy,
): string {
  const { capturedAt: _capturedAt, ...facts } = snapshot;
  const sources = facts.sources
    .map((source) => ({
      ...source,
      candidateKinds: [...source.candidateKinds].sort(),
      properties: [...source.properties].sort((one, two) => compareNotionIds(one.id, two.id)),
      records: {
        ...source.records,
        items: [...source.records.items].sort((one, two) =>
          compareNotionIds(one.pageId, two.pageId),
        ),
      },
      views: {
        ...source.views,
        items: [...source.views.items].sort((one, two) => compareNotionIds(one.id, two.id)),
      },
      templates: {
        ...source.templates,
        items: [...source.templates.items].sort((one, two) => compareNotionIds(one.id, two.id)),
      },
    }))
    .sort((one, two) => compareNotionIds(one.sourceId, two.sourceId));
  const bindings = [...facts.bindings].sort((one, two) =>
    compareNotionIds(canonical(one), canonical(two)),
  );
  const choices = {
    ...policy,
    selections: policy.selections
      .map((selection) => ({ ...selection, sourceIds: [...selection.sourceIds].sort() }))
      .sort((one, two) => compareNotionIds(one.entityType, two.entityType)),
    canonicalPages: [...policy.canonicalPages].sort((one, two) =>
      compareNotionIds(canonical(one), canonical(two)),
    ),
  };
  return `sha256:${createHash('sha256')
    .update(canonical({ snapshot: { ...facts, sources, bindings }, policy: choices }))
    .digest('hex')}`;
}
