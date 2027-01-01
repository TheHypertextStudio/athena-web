/** Find the work a person means by a name. */
import { nameMatch } from '@docket/work/name-match';
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import type { GraphSubject } from '@docket/work-graph/card-data';

import type { GraphKind, WorkGraphRequest } from './contract';

/** What a request turned out to be about. */
export interface FoundSubject {
  /** Null when the request names nothing, which means the whole workspace. */
  readonly subject: GraphSubject | null;
  readonly others: readonly GraphSubject[];
  /** How well it fits, for choosing between workspaces. */
  readonly score: number;
}

/** Work that fits a name, and how well. */
interface Candidate extends GraphSubject {
  readonly score: number;
}

/** Closed work can still be asked for, but open work with a similar name is likelier to be meant. */
const CLOSED_PENALTY = 0.5;

/** Matches this close to the best one are worth mentioning. */
const NEAR = 0.35;
const MOST_OTHERS = 3;

/**
 * Work out what a request is about.
 *
 * @param graph - One workspace's work, with only what the caller may see.
 * @param request - The request's `about` and `scope`.
 * @returns the best match, or null when the request names something this workspace does not have.
 */
export function findSubject(
  graph: WorkGraphOut,
  { about, scope }: Pick<WorkGraphRequest, 'about' | 'scope'>,
): FoundSubject | null {
  if (scope !== undefined) {
    const item = itemsOf(graph).find(({ kind, id }) => kind === scope.kind && id === scope.id);
    return item === undefined ? null : { subject: subjectOf(item), others: [], score: Infinity };
  }
  if (about === undefined) return { subject: null, others: [], score: 0 };
  const candidates = itemsOf(graph)
    .map((item): Candidate => {
      const match = item.id === about ? Infinity : nameMatch(about, item.title);
      return { ...subjectOf(item), score: match - (isClosedWork(item) ? CLOSED_PENALTY : 0) };
    })
    .filter((item) => item.score > 0)
    // The sort is stable, so equal matches stay with the larger thing first.
    .sort((left, right) => right.score - left.score);
  const [best, ...rest] = candidates;
  if (best === undefined) return null;
  return {
    subject: subjectOf(best),
    others: rest
      .filter((item) => best.score - item.score <= NEAR)
      .slice(0, MOST_OTHERS)
      .map(subjectOf),
    score: best.score,
  };
}

type Item = Pick<WorkGraphOut['tasks'][number], 'category'> & {
  readonly id: string;
  readonly kind: GraphKind;
  readonly title: string;
};

/** Everything that can be asked for, larger things first, because a name usually means those. */
function itemsOf(graph: WorkGraphOut): readonly Item[] {
  const named = (
    kind: GraphKind,
    rows: readonly (Omit<Item, 'kind' | 'title'> & { name: string })[],
  ) => rows.map(({ id, name, category }) => ({ id, kind, title: name, category }));
  return [
    ...named('initiative', graph.initiatives),
    ...named('program', graph.programs),
    ...named('project', graph.projects),
    ...graph.tasks.map(({ id, title, category }) => ({
      id,
      kind: 'task' as const,
      title,
      category,
    })),
  ];
}

const subjectOf = ({ kind, id, title }: GraphSubject): GraphSubject => ({ kind, id, title });
