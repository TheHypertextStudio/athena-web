/** `@docket/api` — the work graph read (mounted at `/v1/orgs/:orgId/work-graph`). */
import { InitiativeId, ProjectId } from '@docket/work/ids';
import { WorkGraphOut, WorkGraphRead, WorkGraphScope } from '@docket/work/work-graph-contract';
import { scopeWorkGraph } from '@docket/work/work-graph';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { detailCapabilities } from '../lib/detail-capabilities';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { setMainInitiative } from '../work-graph/main-initiative';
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

/** The Initiative to show a Project under. */
const MainInitiativeBody = z.object({
  initiativeId: InitiativeId.nullable().describe(
    'An Initiative the Project contributes to, or null to take the choice back.',
  ),
});

const MainInitiativeOut = z.object({ projectId: ProjectId, initiativeId: InitiativeId.nullable() });

/** Whether the scope names something in the graph this caller can see. */
function hasScope(graph: WorkGraphOut, scope: WorkGraphScope): boolean {
  const items = {
    initiative: graph.initiatives,
    program: graph.programs,
    project: graph.projects,
  }[scope.kind];
  return items.some((item) => item.id === scope.id);
}

/** Work graph router: one read that every graph surface shares, and the one choice it stores. */
const workGraph = new Hono<AppEnv>()
  .get(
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
  )
  .put(
    '/projects/:projectId/main-initiative',
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Projects',
      summary: 'Choose which initiative the work graph shows a project in',
      capability: 'contribute',
      response: MainInitiativeOut,
      description: `Choose which of a Project's Initiatives the work graph shows it under. Its links do not change. The Project must already contribute to the Initiative.`,
    }),
    zParam(z.object({ projectId: ProjectId })),
    zJson(MainInitiativeBody),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { projectId } = c.req.valid('param');
      const { initiativeId } = c.req.valid('json');
      await setMainInitiative({ orgId, actorId, projectId, initiativeId });
      return ok(c, MainInitiativeOut, { projectId, initiativeId });
    },
  );

export default workGraph;
