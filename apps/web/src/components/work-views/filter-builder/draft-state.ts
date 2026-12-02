/**
 * Pure draft-tree, structural-identity, and filter-seeding state helpers for the filter builder.
 */
import type { ViewTarget } from '@docket/work/view-contract';

import type { WorkViewFilterDraftFor, WorkViewFilterFor, WorkViewFilterShape } from '../view-state';

import type { DraftGroup, DraftIdentity, SeededDraft, SeededEditorState } from './contracts';

/** Create a blank predicate leaf node with no field or operator selected. */
export function emptyPredicate<TTarget extends ViewTarget>(): WorkViewFilterDraftFor<TTarget> {
  return { kind: 'predicate', field: null, operator: null };
}

/** Serialize a numeric child-index path into the dot-delimited key expected by `parseFilterDraft`. */
export function pathKey(path: readonly number[]): string {
  return path.length === 0 ? 'root' : path.join('.');
}

/** Return a copy of `draft` with the node at `path` replaced by `replacement`. */
export function replaceDraft<TTarget extends ViewTarget>(
  draft: WorkViewFilterDraftFor<TTarget>,
  path: readonly number[],
  replacement: WorkViewFilterDraftFor<TTarget>,
): WorkViewFilterDraftFor<TTarget> {
  if (path.length === 0) return replacement;
  if (draft.kind !== 'group') return draft;
  const [head, ...rest] = path;
  return {
    ...draft,
    children: draft.children.map((child, index) =>
      index === head ? replaceDraft(child, rest, replacement) : child,
    ),
  };
}

/** Return a copy of `draft` with the node at `path` removed. */
export function removeDraft<TTarget extends ViewTarget>(
  draft: DraftGroup<TTarget>,
  path: readonly number[],
): DraftGroup<TTarget> {
  const [head, ...rest] = path;
  if (head === undefined) return draft;
  if (rest.length === 0) {
    return { ...draft, children: draft.children.filter((_, index) => index !== head) };
  }
  return {
    ...draft,
    children: draft.children.map((child, index) => {
      if (index !== head || child.kind !== 'group') return child;
      return removeDraft(child, rest);
    }),
  };
}

/** Return a copy of `draft` with `child` appended to the group at `path`. */
export function appendDraft<TTarget extends ViewTarget>(
  draft: DraftGroup<TTarget>,
  path: readonly number[],
  child: WorkViewFilterDraftFor<TTarget>,
): DraftGroup<TTarget> {
  if (path.length === 0) return { ...draft, children: [...draft.children, child] };
  const [head, ...rest] = path;
  return {
    ...draft,
    children: draft.children.map((current, index) => {
      if (index !== head || current.kind !== 'group') return current;
      return appendDraft(current, rest, child);
    }),
  };
}

/** Build a fresh structural identity tree matching `draft`. */
export function identityForDraft<TTarget extends ViewTarget>(
  draft: WorkViewFilterDraftFor<TTarget>,
  allocateId: () => string,
): DraftIdentity {
  return {
    id: allocateId(),
    children:
      draft.kind === 'group'
        ? draft.children.map((child) => identityForDraft(child, allocateId))
        : [],
  };
}

/** Append `child` to the identity node at `path`. */
export function appendIdentity(
  identity: DraftIdentity,
  path: readonly number[],
  child: DraftIdentity,
): DraftIdentity {
  if (path.length === 0) return { ...identity, children: [...identity.children, child] };
  const [head, ...rest] = path;
  return {
    ...identity,
    children: identity.children.map((current, index) =>
      index === head ? appendIdentity(current, rest, child) : current,
    ),
  };
}

/** Remove the identity node at `path`. */
export function removeIdentity(identity: DraftIdentity, path: readonly number[]): DraftIdentity {
  const [head, ...rest] = path;
  if (head === undefined) return identity;
  if (rest.length === 0) {
    return { ...identity, children: identity.children.filter((_, index) => index !== head) };
  }
  return {
    ...identity,
    children: identity.children.map((child, index) =>
      index === head ? removeIdentity(child, rest) : child,
    ),
  };
}

/** Look up the identity node located at `path`, or `null` if absent. */
export function identityAtPath(
  identity: DraftIdentity,
  path: readonly number[],
): DraftIdentity | null {
  let current: DraftIdentity | undefined = identity;
  for (const index of path) current = current?.children[index];
  return current ?? null;
}

/** Collect every node ID within an identity subtree. */
export function collectIdentityIds(identity: DraftIdentity): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (node: DraftIdentity): void => {
    ids.add(node.id);
    node.children.forEach((child) => {
      visit(child);
    });
  };
  visit(identity);
  return ids;
}

/** Convert negated node IDs into dot-delimited draft paths for `parseFilterDraft`. */
export function negatedPathsForIdentity(
  identity: DraftIdentity,
  negatedIds: ReadonlySet<string>,
): readonly string[] {
  const paths: string[] = [];
  const visit = (node: DraftIdentity, path: readonly number[]): void => {
    if (negatedIds.has(node.id)) paths.push(pathKey(path));
    node.children.forEach((child, index) => {
      visit(child, [...path, index]);
    });
  };
  visit(identity, []);
  return paths;
}

/** Recursively convert a validated filter AST node into an editable draft and identity tree. */
export function seedDraftNode<TTarget extends ViewTarget>(
  filter: WorkViewFilterShape<TTarget>,
  allocateId: () => string,
): SeededDraft<TTarget> {
  if (filter.kind === 'not') {
    const child = seedDraftNode(filter.child, allocateId);
    return {
      ...child,
      negatedNodeIds: new Set([...child.negatedNodeIds, child.identity.id]),
    };
  }
  if (filter.kind === 'all' || filter.kind === 'any') {
    const children = filter.children.map((child) => seedDraftNode(child, allocateId));
    return {
      draft: {
        kind: 'group',
        join: filter.kind,
        children: children.map((child) => child.draft),
      },
      identity: {
        id: allocateId(),
        children: children.map((child) => child.identity),
      },
      negatedNodeIds: new Set(children.flatMap((child) => [...child.negatedNodeIds])),
    };
  }
  if (!('field' in filter)) {
    throw new Error('A validated filter node must be a group, not, or predicate.');
  }
  return {
    draft: {
      kind: 'predicate',
      field: filter.field,
      operator: filter.operator,
      ...('operand' in filter ? { operand: filter.operand } : {}),
    },
    identity: { id: allocateId(), children: [] },
    negatedNodeIds: new Set(),
  };
}

/** Seed the root group draft, identity tree, and negated IDs from an initial filter. */
export function seedEditor<TTarget extends ViewTarget>(
  filter: WorkViewFilterFor<TTarget> | null | undefined,
  allocateId: () => string,
): SeededEditorState<TTarget> {
  if (!filter) {
    const draft: DraftGroup<TTarget> = {
      kind: 'group',
      join: 'all',
      children: [emptyPredicate<TTarget>()],
    };
    return {
      draft,
      identity: identityForDraft(draft, allocateId),
      negatedNodeIds: new Set(),
    };
  }
  const seeded = seedDraftNode(filter, allocateId);
  if (seeded.draft.kind === 'group') {
    return {
      draft: seeded.draft,
      identity: seeded.identity,
      negatedNodeIds: seeded.negatedNodeIds,
    };
  }
  return {
    draft: { kind: 'group', join: 'all', children: [seeded.draft] },
    identity: { id: allocateId(), children: [seeded.identity] },
    negatedNodeIds: seeded.negatedNodeIds,
  };
}
