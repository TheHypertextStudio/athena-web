import { SearchDocumentKind, type SearchResult, type SearchRoute } from '../contracts/search';
import { z } from 'zod';

import { type SearchCaller, searchWorkspace } from '../search/query';
import { graphViewableKeys } from '../work-graph/access';
import type { McpActor } from './auth';
import type { McpContext } from './auth';
import { registerOptionalTaskTool, type McpRegistrar } from './catalog';
import { WIDGET, widgetMeta } from './apps';
import { entityRenderMeta, type EntityReadResult } from './apps/entity-render';
import type { ProjectWorkIndex } from './project-work';
import type { ReadSink } from './resource-work-hydrators';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { createTaskToolHandler } from './task-tools';
import { ApiError } from '../error';
import { DESCRIPTOR_HINT, type DescriptorKind, resolveDescriptor } from './descriptors';
import { entityHref, entityListHref, type ReadableType, webUrl } from './entity-href';
import { READABLE_TYPES, readEntity } from './resources';
import { requireScope } from './scope';

/**
 * Which readable types can also be addressed by name.
 *
 * @remarks
 * Tasks, comments, updates, sessions, agents, and saved views have no stable human handle — a task
 * title is neither unique nor short-lived enough to resolve — so those stay id-only.
 */
const NAMEABLE: Partial<Record<(typeof READABLE_TYPES)[number], DescriptorKind>> = {
  project: 'project',
  program: 'program',
  initiative: 'initiative',
  team: 'team',
  cycle: 'cycle',
};

const entityRefsSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(50)
  .describe(
    'The entities to read. Named references are accepted where that entity type supports them.',
  );

const entityReadOutputSchema = {
  items: z.array(z.looseObject({ id: z.string(), href: z.string() })),
  missing: z.array(z.object({ ref: z.string(), reason: z.string() })),
};

const SEMANTIC_READ_TOOLS = [
  ['task', 'get_tasks', 'Tasks', WIDGET.tasks],
  ['project', 'get_projects', 'Projects', WIDGET.projects],
  ['program', 'get_programs', 'Programs', WIDGET.programs],
  ['initiative', 'get_initiatives', 'Initiatives', WIDGET.initiatives],
  ['cycle', 'get_cycles', 'Cycles', WIDGET.cycles],
  ['team', 'get_teams', 'Teams', WIDGET.teams],
  ['update', 'get_updates', 'Updates', WIDGET.updates],
  ['comment', 'get_comments', 'Comments', WIDGET.comments],
  ['session', 'get_sessions', 'Sessions', WIDGET.sessions],
  ['agent', 'get_agents', 'Agents', WIDGET.agents],
  ['view', 'get_views', 'Views', WIDGET.views],
  ['org', 'get_organizations', 'Organizations', WIDGET.organizations],
] as const satisfies readonly [ReadableType, string, string, string][];

/** Add presentation-safe navigation to an otherwise unchanged hydrated read DTO. */
function withEntityHref(
  value: unknown,
  orgId: string,
  type: ReadableType,
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(500, 'internal', 'Internal error');
  }
  const item = value as Record<string, unknown>;
  const id = typeof item['id'] === 'string' ? item['id'] : null;
  if (!id) throw new ApiError(500, 'internal', 'Internal error');
  return { ...item, href: entityHref(orgId, type, id) };
}

/**
 * Read a same-type batch and return it as a tool result: the payload for the model, and its render
 * model in `_meta` for the card.
 */
async function readResult(
  ctx: McpContext,
  orgId: string,
  type: ReadableType,
  refs: readonly string[],
): Promise<ReturnType<typeof jsonResult>> {
  requireScope(ctx.scopes, 'work:read');
  const { data, work } = await readEntities(ctx, orgId, type, refs);
  return jsonResult(data, entityRenderMeta(data.items, work));
}

/** A same-type batch, and what its card gets beside it. */
interface EntityRead {
  readonly data: EntityReadResult;
  /**
   * A single project's browsable work, keyed by project id, for its card only.
   *
   * @remarks
   * A project read names its first few open tasks, which is what the model needs. The card needs
   * the whole list to browse, so it gets it in `_meta`, where the model never reads it. The project
   * read builds it from the rows it already loaded. A batch shows one row per project and gets none.
   */
  readonly work: Record<string, ProjectWorkIndex> | undefined;
}

/** Read a same-type batch with the same resolution and authorization semantics as legacy `get`. */
async function readEntities(
  ctx: McpContext,
  orgId: string,
  type: ReadableType,
  refs: readonly string[],
): Promise<EntityRead> {
  const kind = NAMEABLE[type];
  const settled = await Promise.all(
    refs.map(async (ref) => {
      try {
        const id = kind ? await resolveDescriptor(orgId, kind, ref, 'refs') : ref;
        const sink: ReadSink = {};
        const value = withEntityHref(await readEntity(ctx, orgId, type, id, sink), orgId, type);
        return { ok: true as const, id, value, workIndex: sink.workIndex };
      } catch (err) {
        return { ok: false as const, ref, reason: err instanceof ApiError ? err.code : 'internal' };
      }
    }),
  );
  const found = settled.filter((row) => row.ok);
  const only = found.length === 1 ? found[0] : undefined;
  return {
    data: {
      items: found.map((row) => row.value),
      missing: settled.filter((row) => !row.ok).map(({ ref, reason }) => ({ ref, reason })),
    },
    work: only?.workIndex ? { [only.id]: only.workIndex } : undefined,
  };
}
import { listWork, listWorkFilters, WORK_ENTITIES, WorkRow, type ListWorkInput } from './list-work';
import { decodeWorkCursor, orgIdParam, pageWorkRows } from './tools-shared';

const listWorkInputSchema = {
  orgId: orgIdParam,
  entity: z
    .enum(WORK_ENTITIES)
    .describe('Which kind of work to enumerate. Filters are validated against this choice.'),
  // Spread rather than restated: a filter the query understands is a filter the tool accepts.
  ...listWorkFilters,
  limit: z.number().int().min(1).max(200).default(50).describe('Maximum rows to return.'),
  cursor: z.string().optional().describe('An opaque cursor from a previous page.'),
};

const listWorkOutputSchema = {
  graphScope: z.object({ kind: z.literal('project'), id: z.string() }).optional(),
  entity: z.enum(WORK_ENTITIES),
  items: z.array(WorkRow),
  listHref: z
    .string()
    .describe('The page listing this kind of work, for what the card cannot fit.'),
  nextCursor: z.string().optional(),
};

const findInputSchema = {
  orgId: orgIdParam,
  query: z
    .string()
    .min(1)
    .describe('What to look for. Matched against titles, summaries, and body text.'),
  kinds: z
    .array(SearchDocumentKind)
    .optional()
    .describe('Restrict to these kinds of thing. Omit to search everything.'),
  assigneeIds: z.array(z.string()).optional().describe('Only items assigned to these actor ids.'),
  ownerIds: z.array(z.string()).optional().describe('Only items owned or led by these actor ids.'),
  labelIds: z.array(z.string()).optional().describe('Only items carrying these label ids.'),
  statuses: z
    .array(z.string())
    .optional()
    .describe("Only items in these statuses or workflow states (e.g. 'active', 'todo')."),
  from: z.iso.datetime().optional().describe('Only items updated at or after this instant.'),
  to: z.iso.datetime().optional().describe('Only items updated at or before this instant.'),
  includeArchived: z.boolean().default(false).describe('Include archived items.'),
  limit: z.number().int().min(1).max(50).default(20).describe('Maximum results to return.'),
  cursor: z.string().optional().describe('An opaque cursor from a previous page of results.'),
};

const findOutputSchema = {
  items: z.array(
    z.object({
      kind: z.string(),
      id: z.string(),
      title: z.string(),
      href: z.string().optional().describe('Clickable URL in the product app, when available.'),
      summary: z.string().optional(),
      subjectKind: z.string().optional(),
      subjectId: z.string().optional(),
    }),
  ),
  facets: z.array(z.looseObject({ field: z.string() })),
  nextCursor: z.string().optional(),
};

/**
 * Project the caller onto the identity the search engine filters visibility by.
 *
 * @param ctx - The authenticated MCP caller.
 * @returns the matching {@link SearchCaller}.
 */
function searchCallerFor(ctx: McpContext): SearchCaller {
  return ctx.principal.kind === 'user'
    ? { kind: 'user', userId: ctx.principal.userId }
    : {
        kind: 'agent',
        actorId: ctx.principal.agentActorId,
        organizationId: ctx.principal.orgId,
      };
}

/**
 * Reduce a search route to the id an agent can actually act on next.
 *
 * @remarks
 * A result's own document id (`task:<org>:<entity>`) is an index key, not something any tool
 * accepts. The route is where the real entity id lives, and it differs per result shape — an
 * `entity` hit points at itself, a `content` hit at the comment or update, an `activity` hit at
 * the event. Purely external hits have no Docket id at all.
 *
 * @param route - The result's typed route.
 * @returns the actionable id, or null when the hit lives entirely outside Docket.
 */
function actionableId(route: SearchRoute): string | null {
  switch (route.type) {
    case 'entity':
      return route.entityId;
    case 'content':
      return route.contentId;
    case 'activity':
      return route.eventId;
    case 'calendar_event':
      return route.calendarEventId;
    case 'external':
      return null;
  }
}

function searchRouteHref(route: SearchRoute): string | null {
  return 'href' in route && route.href ? webUrl(route.href) : null;
}

/**
 * Shape one search hit for a tool caller.
 *
 * @param item - The engine's result row.
 * @returns the compact projection, or null when the hit carries no actionable Docket id.
 */
function findItem(item: SearchResult) {
  const id = actionableId(item.route);
  if (!id) return null;
  const href = searchRouteHref(item.route);
  return {
    kind: item.kind,
    id,
    title: item.title,
    ...(href ? { href } : {}),
    ...(item.summary ? { summary: item.summary } : {}),
    ...(item.subject ? { subjectKind: item.subject.kind, subjectId: item.subject.id } : {}),
  };
}

async function listGraphScope(actor: McpActor, entity: string, filters: ListWorkInput) {
  if (entity !== 'task' || !filters.project || filters.archived === true) return {};
  const id = await resolveDescriptor(actor.orgId, 'project', filters.project, 'project');
  const keys = await graphViewableKeys(actor, [{ kind: 'project', id }]);
  return keys.has(`project:${id}`) ? { graphScope: { kind: 'project' as const, id } } : {};
}

/** Register list_work, find, and get on `server`. */
export function registerViewPlanTools(server: McpRegistrar, ctx: McpContext): void {
  const listWorkTool = (input: z.infer<z.ZodObject<typeof listWorkInputSchema>>) =>
    runTool(async () => {
      // A read still requires `view` on the org root; a caller who can't see the org
      // gets the existence-hiding not-found (-32002 surfaced as isError text), never a
      // forbidden — mcp-surface.md §3.1.
      const actorCtx = await scopedActor(ctx, input.orgId, 'work:read');
      await authorize(actorCtx, 'view', {
        kind: 'organization',
        id: input.orgId,
        orgId: input.orgId,
      });

      const { entity, limit, cursor, orgId, ...filters } = input;
      const rows = await listWork(
        orgId,
        actorCtx.actorId,
        entity,
        filters,
        limit,
        decodeWorkCursor(cursor),
      );
      const { items, nextCursor } = pageWorkRows(rows, limit);
      return jsonResult({
        entity,
        items,
        ...(await listGraphScope(actorCtx, entity, filters)),
        listHref: entityListHref(orgId, entity),
        ...(nextCursor ? { nextCursor } : {}),
      });
    });

  registerOptionalTaskTool(
    server,
    'list_work',
    {
      title: 'List work',
      description:
        'Enumerate live tasks, projects, programs or initiatives using exact filters such as assignee, blocked, due or unfiled. Names and IDs accepted. Use view_work_graph to explore dependencies and remaining work. Use find for relevance search; its index briefly trails writes.',
      inputSchema: listWorkInputSchema,
      outputSchema: listWorkOutputSchema,
      _meta: widgetMeta(WIDGET.workList),
      annotations: {
        title: 'List work',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      execution: { taskSupport: 'optional' },
    },
    createTaskToolHandler<typeof listWorkInputSchema>(listWorkTool),
    listWorkTool,
  );

  for (const [type, name, title, widget] of SEMANTIC_READ_TOOLS) {
    server.registerTool(
      name,
      {
        title: `Get ${title}`,
        description: `Read ${title.toLowerCase()} by ID.`,
        inputSchema: { orgId: orgIdParam, refs: entityRefsSchema },
        outputSchema: entityReadOutputSchema,
        _meta: widgetMeta(widget),
        annotations: {
          title: `Get ${title}`,
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (input) => runTool(() => readResult(ctx, input.orgId, type, input.refs)),
    );
  }

  server.registerTool(
    'get',
    {
      title: 'Get',
      description:
        'Legacy generic entity read. Prefer a type-specific `get_*` tool so Docket can render the right semantic view.',
      inputSchema: {
        orgId: orgIdParam,
        type: z
          .enum(READABLE_TYPES)
          .describe('What kind of entity the refs name. All refs in one call share a type.'),
        refs: entityRefsSchema.describe(
          `The entities to read. Projects, programs, initiatives, teams, and cycles also accept names. ${DESCRIPTOR_HINT}`,
        ),
      },
      outputSchema: entityReadOutputSchema,
      // Direct callers retain a stable endpoint, but a model should choose a view whose name and
      // widget carry the resource's semantics rather than a generic type switch.
      _meta: widgetMeta(WIDGET.entity, ['app']),
      annotations: {
        title: 'Get',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => runTool(() => readResult(ctx, input.orgId, input.type, input.refs)),
  );

  server.registerTool(
    'find',
    {
      title: 'Find',
      description:
        "Search workspace content by relevance. Use list_work for exact enumeration. Indexing trails writes; reuse newly created IDs.\n\nSearch all workspace content by relevance, including work, comments, updates, files, events, agent sessions, teams, members and labels. Use list_work for exact enumeration. The index briefly trails writes; reuse a newly created item's returned ID.",
      inputSchema: findInputSchema,
      outputSchema: findOutputSchema,
      annotations: {
        title: 'Find',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        // Membership in the org is the entry gate; per-row visibility (private tasks, grant-gated
        // subjects, activity the caller is not a recipient of) is enforced inside searchWorkspace.
        const actorCtx = await scopedActor(ctx, input.orgId, 'work:read');
        await authorize(actorCtx, 'view', {
          kind: 'organization',
          id: input.orgId,
          orgId: input.orgId,
        });
        const result = await searchWorkspace({
          scope: 'org',
          caller: searchCallerFor(ctx),
          orgId: input.orgId,
          activeOrgId: input.orgId,
          params: {
            q: input.query,
            limit: input.limit,
            includeArchived: input.includeArchived,
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.kinds ? { kinds: input.kinds } : {}),
            ...(input.assigneeIds ? { assigneeIds: input.assigneeIds } : {}),
            ...(input.ownerIds ? { ownerIds: input.ownerIds } : {}),
            ...(input.labelIds ? { labelIds: input.labelIds } : {}),
            ...(input.statuses ? { statuses: input.statuses } : {}),
            ...(input.from ? { from: input.from } : {}),
            ...(input.to ? { to: input.to } : {}),
          },
        });
        return jsonResult({
          items: result.items.map(findItem).filter((item) => item !== null),
          facets: result.facets,
          ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
        });
      }),
  );
}
