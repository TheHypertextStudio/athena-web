/** Turn one workspace's work and a request into the answer an assistant reads and the graph it shows. */
import { scopeWorkGraph } from '@docket/work/work-graph';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import type { WorkGraphCardData } from '@docket/work-graph/card-data';
import { workGraphCatalog, type WorkGraphNames } from '@docket/work-graph/catalog';

import { answerFor } from './answer';
import { cardData, graphHref, scopeOf, selectWork } from './card';
import { WorkGraphAnswer, type WorkGraphRequest } from './contract';
import { resolveFilters } from './filters';
import type { FoundSubject } from './subject';

/** A workspace's work, holding only what the caller may see. */
export interface OpenWorkspace {
  readonly orgId: string;
  readonly name: string;
  /** Who "me" is. */
  readonly actorId: string;
  readonly graph: WorkGraphOut;
}

/** Both halves of a response, or a sentence that says what is wrong with the request. */
export type GraphResponse =
  | { readonly answer: WorkGraphAnswer; readonly card: WorkGraphCardData }
  | { readonly problem: string };

/**
 * Respond to a request.
 *
 * @param workspace - The workspace it is about.
 * @param found - What in that workspace it is about, from `findSubject`.
 * @param names - The workspace's people and teams.
 */
export function respond(
  workspace: OpenWorkspace,
  found: FoundSubject,
  names: WorkGraphNames,
  request: WorkGraphRequest,
): GraphResponse {
  const { orgId, graph } = workspace;
  const { subject } = found;
  const { show, search } = request;
  const scoped = scopeWorkGraph(graph, scopeOf(subject));
  const catalog = workGraphCatalog(scoped, names, subject?.kind === 'project');
  const resolved = resolveFilters(request.filters, catalog, workspace.actorId);
  if ('problem' in resolved) return resolved;
  const selection = { orgId, graph, subject, catalog, filters: resolved.terms, search };
  const model = selectWork(selection);
  const answer = WorkGraphAnswer.parse(
    answerFor({
      orgId,
      workspace: workspace.name,
      subject,
      others: found.others,
      show,
      everything: model,
      people: names.people,
      href: graphHref(orgId, subject, show),
    }),
  );
  const { counts } = answer;
  const card = cardData({ ...selection, workspace: workspace.name, request, model, names, counts });
  return { answer, card };
}
