/** `view_work_graph`: remaining work and what blocks what, with a graph the person can explore. */
import { actor, db, label, team } from '@docket/db';
import { WorkGraphOut } from '@docket/work/work-graph-contract';
import { WORK_GRAPH_META_KEY } from '@docket/work-graph/card-data';
import type { NamedItem, WorkGraphNames } from '@docket/work-graph/catalog';
import { eq } from 'drizzle-orm';

import { ApiError, NotFoundError } from '../error';
import { answerText } from '../work-graph/answer';
import { WorkGraphAnswer, WorkGraphRequest } from '../work-graph/contract';
import { type OpenWorkspace, respond } from '../work-graph/respond';
import { findSubject, type FoundSubject } from '../work-graph/subject';
import { readWorkspaceGraph } from '../work-graph/workspace';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { WIDGET, widgetMeta } from './apps';
import { authorize, errorResult, jsonResult, runTool, scopedActor } from './result';
import { requireScope } from './scope';
import { callerMemberships } from './workspace-memberships';

/** Register the work graph for people and agents. */
export function registerWorkGraphTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'view_work_graph',
    {
      title: 'View work graph',
      // Local models read only the first paragraph, which keeps the shared toolbox under its
      // prompt ceiling. MCP hosts read the rest too.
      description:
        'Show remaining work and what blocks what, for anything the person names, such as "launching Curfew".\n\nReturns counts, what to do next and what is blocked, and shows the person a graph to explore. Pass their words in about. Filter, regroup, search or zoom with the other fields. Call it again to change what is shown. It never changes work.',
      inputSchema: WorkGraphRequest.shape,
      outputSchema: WorkGraphAnswer.shape,
      _meta: widgetMeta(WIDGET.workGraph),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        requireScope(ctx.scopes, 'work:read');
        const request = WorkGraphRequest.parse(input);
        const workspaces = await openEach(ctx, request.orgId);
        const namesNothing = request.about === undefined && request.scope === undefined;
        if (workspaces.length > 1 && namesNothing) return whichWorkspace(workspaces);
        const match = bestMatch(workspaces, request);
        if (match !== null) return showGraph(match, request);
        if (request.about === undefined || workspaces.length === 0) throw new NotFoundError();
        return nothingFound(request, workspaces);
      }),
  );
}

/** A workspace and what the request is about in it. */
interface Match {
  readonly workspace: OpenWorkspace;
  readonly found: FoundSubject;
}

/** The people, teams and labels of a workspace by name. */
async function readNames(orgId: string): Promise<WorkGraphNames> {
  const [people, teams, labels] = await Promise.all([
    db
      .select({ id: actor.id, name: actor.displayName })
      .from(actor)
      .where(eq(actor.organizationId, orgId))
      .orderBy(actor.id),
    db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(eq(team.organizationId, orgId))
      .orderBy(team.id),
    db
      .select({ id: label.id, name: label.name, color: label.color })
      .from(label)
      .where(eq(label.organizationId, orgId))
      .orderBy(label.id),
  ]);
  return { people, teams, labels };
}

/** Read one workspace's work, or fail the way every other tool does when the caller may not. */
async function openWorkspace(ctx: McpContext, { id, name }: NamedItem): Promise<OpenWorkspace> {
  const caller = await scopedActor(ctx, id, 'work:read');
  await authorize(caller, 'view', { kind: 'organization', id, orgId: id });
  const rows = await readWorkspaceGraph({ orgId: id, actorId: caller.actorId, closed: true });
  return { orgId: id, name, actorId: caller.actorId, graph: WorkGraphOut.parse(rows) };
}

/** Read each workspace that could hold the answer. One the caller may not view is passed over. */
async function openEach(ctx: McpContext, orgId: string | undefined): Promise<OpenWorkspace[]> {
  const memberships = await callerMemberships(ctx);
  const workspaces = memberships.map(({ org }) => ({ id: org.id, name: org.name }));
  if (orgId !== undefined) {
    const named = workspaces.find((item) => item.id === orgId);
    return [await openWorkspace(ctx, named ?? { id: orgId, name: 'Workspace' })];
  }
  const opened = await Promise.allSettled(workspaces.map((item) => openWorkspace(ctx, item)));
  return opened.flatMap((result) => {
    if (result.status === 'fulfilled') return [result.value];
    if (result.reason instanceof ApiError) return [];
    throw result.reason;
  });
}

/** Find what the request is about in the workspace where it fits best. */
function bestMatch(workspaces: readonly OpenWorkspace[], request: WorkGraphRequest): Match | null {
  const matches = workspaces.flatMap((workspace): Match[] => {
    const found = findSubject(workspace.graph, request);
    return found === null ? [] : [{ workspace, found }];
  });
  const [best] = matches.sort((left, right) => right.found.score - left.found.score);
  return best ?? null;
}

/** What to say when there is nothing to show, so that the assistant can ask again. */
function nothingFound(request: WorkGraphRequest, workspaces: readonly OpenWorkspace[]) {
  const names = workspaces.map((item) => item.name).join(', ');
  return errorResult(
    `No initiative, program, project or task matches "${request.about ?? ''}" in ${names}. Use find to look for it, then call again with its ID in scope.`,
  );
}

/** Ask which workspace is meant. A whole workspace is too much to guess at. */
function whichWorkspace(workspaces: readonly OpenWorkspace[]) {
  const names = workspaces.map((item) => `${item.name} (${item.orgId})`).join(', ');
  return errorResult(`Say what to show with about, or choose a workspace with orgId: ${names}.`);
}

async function showGraph({ workspace, found }: Match, request: WorkGraphRequest) {
  const response = respond(workspace, found, await readNames(workspace.orgId), request);
  if ('problem' in response) return errorResult(response.problem);
  const { answer, card } = response;
  const text = `${answerText(answer)}\n${JSON.stringify(answer, null, 2)}`;
  return {
    ...jsonResult(answer, { [WORK_GRAPH_META_KEY]: card }),
    content: [{ type: 'text' as const, text }],
  };
}
