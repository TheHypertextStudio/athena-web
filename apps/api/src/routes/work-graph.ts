/** `@docket/api` — the work graph read (mounted at `/v1/orgs/:orgId/work-graph`). */
import { WorkGraphOut, WorkGraphRead, WorkGraphScope } from '@docket/work/work-graph-contract';
import { scopeWorkGraph } from '@docket/work/work-graph';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { detailCapabilities } from '../lib/detail-capabilities';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zQuery } from '../lib/validate';
import { readWorkspaceGraph } from '../work-graph/workspace';

/** What to draw. `scopeKind` and `scopeId` go together. */
const WorkGraphQuery = z
  .object({
    scopeKind: z
      .enum(['initiative', 'program', 'project'])
      .optional()
      .describe('Narrow the graph to one Initiative, Program or Project. Needs `scopeId`.'),
    scopeId: z.string().optional().describe('Id of the scope. Needs `scopeKind`.'),
    closed: z
      .enum(['true', 'false'])
      .default('false')
      .describe('Include completed and canceled Tasks. Defaults to false.'),
  })
  .refine((query) => (query.scopeKind === undefined) === (query.scopeId === undefined), {
    message: 'Send scopeKind and scopeId together.',
    path: ['scopeId'],
  });

/** Whether the scope names something in the graph this caller can see. */
function hasScope(graph: WorkGraphOut, scope: WorkGraphScope): boolean {
  const items = {
    initiative: graph.initiatives,
    program: graph.programs,
    project: graph.projects,
  }[scope.kind];
  return items.some((item) => item.id === scope.id);
}

/** Work graph router: one read that every graph surface shares. */
const workGraph = new Hono<AppEnv>().get(
  '/',
  apiDoc({
    tag: 'Tasks',
    summary: 'Get the work graph',
    response: WorkGraphRead,
    description: `Return the Tasks, Projects, Programs, Initiatives and Milestones the caller can see, with the dependencies between them. Send \`scopeKind\` and \`scopeId\` to narrow it to one Initiative, Program or Project.

A narrowed graph keeps the open Tasks outside the scope that block work inside it, marked with \`outside\`. A Task's \`blocked\` value is true when it waits on another open Task, directly or through a parent, even when the caller cannot see that other Task.

Archived work is left out. Completed and canceled Tasks are left out unless \`closed\` is \`true\`. Task counts on Projects include completed Tasks either way.`,
  }),
  zQuery(WorkGraphQuery),
  async (c) => {
    const { orgId, actorId, capabilities } = c.get('actorCtx');
    const canContribute = detailCapabilities(capabilities).contribute;
    const query = c.req.valid('query');
    const graph = WorkGraphOut.parse(
      await readWorkspaceGraph({ orgId, actorId, closed: query.closed === 'true' }),
    );
    if (query.scopeKind === undefined) return ok(c, WorkGraphRead, { ...graph, canContribute });
    const scope = WorkGraphScope.safeParse({ kind: query.scopeKind, id: query.scopeId });
    if (!scope.success || !hasScope(graph, scope.data)) throw new NotFoundError('Work not found');
    return ok(c, WorkGraphRead, { ...scopeWorkGraph(graph, scope.data), canContribute });
  },
);

export default workGraph;
