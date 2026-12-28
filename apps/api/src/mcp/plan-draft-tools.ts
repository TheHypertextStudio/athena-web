/**
 * `@docket/api` — the planning canvas tools: `plan_start`, `plan_read`, `plan_draft`, `plan_commit`.
 *
 * @remarks
 * These are how Athena shapes a plan with a person on the canvas. A plan draft is private to its
 * owner and has no workspace consequence until a commit, which is why `plan_start` and
 * `plan_draft` carry the `docket/approval: private_draft` metadata: the loop executes them
 * without a proposal so a conversation can fill the canvas in as it happens. `plan_commit` is an
 * ordinary gated write, so under the default dial Athena's offer to confirm a part of the plan
 * lands in the thread as a proposal the person approves.
 *
 * Every tool resolves the caller as a user principal. A registered agent has no personal plans,
 * so it is told the plan does not exist rather than being refused.
 */
import { isExistingWorkTruncated, refreshExistingWork } from '../lib/plan-draft/existing-work';
import type { PlanDraftRow } from '../lib/plan-draft/store';
import {
  PlanCommitCounts,
  PlanDocument,
  PlanNodeKind,
  PlanObjectSnapshot,
  PlanOp,
  PlanPlaced,
  PlanRosterPerson,
  PlanRosterTeam,
  PlanTemplateOption,
  PLAN_TOOL_NAMES,
} from '@docket/work/plan-draft-contract';
import { TeamId } from '@docket/identity-access/ids';
import { OptionalChoice } from '@docket/work/work-template-blueprint';
import { agentSession, db } from '@docket/db';
import { planCounts } from '@docket/work/plan-draft';
import type { InitiativeId } from '@docket/work/ids';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { requirePlanTemplateDecisions } from './plan-template-decisions';
import { templateDecisionFields } from './template-selection';

import { NotFoundError } from '../error';
import { commitPlanNodes } from '../lib/plan-draft/commit';
import { originFor } from '../lib/provenance/context';
import {
  attachPlanSession,
  createOrReopenPlan,
  listPlanRoster,
  listPlanTemplates,
  loadOwnedPlan,
  patchPlan,
  planHref,
  presentPlan,
} from '../lib/plan-draft/store';
import { WIDGET, widgetMeta } from './apps';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { DESCRIPTOR_HINT, resolveOptional } from './descriptors';
import { webUrl } from './entity-href';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { orgIdParam } from './tools-shared';

/** The metadata key and value that mark a first-party tool as writing only to a private draft. */
export const PRIVATE_DRAFT_META = { 'docket/approval': 'private_draft' } as const;

/** Annotations for a tool that writes only to the caller's private draft. */
const PRIVATE_DRAFT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const planIdParam = z.string().min(1);

const planCountsSchema = z.object({
  initiatives: z.number().int(),
  programs: z.number().int(),
  milestones: z.number().int(),
  projects: z.number().int(),
  tasks: z.number().int(),
  draft: z.number().int(),
});

const BlueprintOptionInput = z.object({
  previewToken: z.string().min(1).optional(),
  creationTeamId: TeamId.optional(),
  optionalChoices: z.array(OptionalChoice).optional(),
});

/**
 * The Athena session hosting this conversation, when the session id names one.
 *
 * @remarks
 * The same `sessionId` parameter carries an Athena session id when the loop's in-process toolbox
 * built the server and an MCP transport session id when a remote client did. Only the former is a
 * conversation a plan can belong to, so the id is attached only when an `agent_session` row exists.
 */
async function hostingSessionId(sessionId: string | null): Promise<string | null> {
  if (sessionId === null) return null;
  const rows = await db
    .select({ id: agentSession.id })
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  return rows[0]?.id ?? null;
}

/** The owner behind a user principal, or not-found for a registered agent. */
function ownerOf(ctx: McpContext): string {
  if (ctx.principal.kind !== 'user') throw new NotFoundError('Plan not found');
  return ctx.principal.userId;
}

const McpPlanPlaced = PlanPlaced.extend({
  title: z.string().describe('What it is called.'),
  href: z.string().describe('Clickable URL in the product app.'),
  parent: z.string().optional().describe('Parent ref in this plan, when nested.'),
});

/** Rewrite confirmed-node snapshot routes to full web app URLs for MCP callers. */
function absoluteObjects(
  objects: Record<string, PlanObjectSnapshot>,
): Record<string, PlanObjectSnapshot> {
  return Object.fromEntries(
    Object.entries(objects).map(([ref, snapshot]) => [
      ref,
      { ...snapshot, href: webUrl(snapshot.href) },
    ]),
  );
}

/** The fields every plan tool reports about a plan. */
function planSummary(row: PlanDraftRow) {
  return {
    planId: row.id,
    href: webUrl(planHref(row)),
    title: row.title,
    status: row.status,
    revision: row.revision,
    counts: planCounts(row.document),
  };
}

/** Register the four planning tools on `server`. */
export function registerPlanDraftTools(
  server: McpRegistrar,
  ctx: McpContext,
  sessionId: string | null,
): void {
  registerPlanStart(server, ctx, sessionId);
  registerPlanRead(server, ctx);
  registerPlanDraft(server, ctx);
  registerPlanCommit(server, ctx);
}

const planReadOutputSchema = {
  planId: z.string(),
  organizationId: z.string(),
  rootInitiativeId: z.string().nullable(),
  sessionId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  href: z.string(),
  title: z.string(),
  status: z.string(),
  revision: z.number().int(),
  counts: planCountsSchema,
  document: PlanDocument,
  objects: z.record(z.string(), PlanObjectSnapshot),
  existingTruncated: z.boolean(),
  templates: z
    .array(PlanTemplateOption)
    .describe('Visible templates with metadata, defaults, and bodies.'),
  people: z.array(PlanRosterPerson),
  teams: z.array(PlanRosterTeam),
};

async function presentedPlanResult(row: PlanDraftRow) {
  const [presented, templates, roster, existingTruncated] = await Promise.all([
    presentPlan(row),
    listPlanTemplates(row),
    listPlanRoster(row),
    isExistingWorkTruncated(row),
  ]);
  return jsonResult({
    ...planSummary(row),
    organizationId: presented.organizationId,
    rootInitiativeId: presented.rootInitiativeId,
    sessionId: presented.sessionId,
    createdAt: presented.createdAt,
    updatedAt: presented.updatedAt,
    document: presented.document,
    objects: absoluteObjects(presented.objects),
    existingTruncated,
    templates,
    ...roster,
  });
}

/** Register plan_start: open or resume the plan this conversation shapes. */
function registerPlanStart(server: McpRegistrar, ctx: McpContext, sessionId: string | null): void {
  server.registerTool(
    PLAN_TOOL_NAMES.start,
    {
      title: 'Start a plan',
      description:
        'Open or reopen a planning draft on the canvas. Returns document, live objects, templates, and roster (humans and agents). Nothing is created until plan_commit.\n\nUse when the person describes initiative-sized work. Generally apply a fitting template and fill its Markdown sections. A rooted plan includes existing programs, projects, milestones, open tasks/subtasks, and edges. Put draft work under them by ref.',
      inputSchema: {
        orgId: orgIdParam,
        initiative: z
          .string()
          .optional()
          .describe(`Existing initiative to root on. ${DESCRIPTOR_HINT}`),
        title: z.string().min(1).max(200).optional(),
      },
      outputSchema: planReadOutputSchema,
      _meta: { ...PRIVATE_DRAFT_META },
      annotations: PRIVATE_DRAFT_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const ownerUserId = ownerOf(ctx);
        await scopedActor(ctx, input.orgId, 'work:read');
        const initiativeId = await resolveOptional(
          input.orgId,
          'initiative',
          input.initiative,
          'initiative',
        );
        const hostSessionId = await hostingSessionId(sessionId);
        const created = await createOrReopenPlan(ownerUserId, {
          organizationId: input.orgId,
          ...(initiativeId ? { initiativeId: initiativeId as InitiativeId } : {}),
          ...(input.title ? { title: input.title } : {}),
          sessionId: hostSessionId,
        });
        const row = hostSessionId ? await attachPlanSession(created, hostSessionId) : created;
        return presentedPlanResult(row);
      }),
  );
}

/** Register plan_read: the current document and revision. */
function registerPlanRead(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    PLAN_TOOL_NAMES.read,
    {
      title: 'Read a plan',
      description:
        'Read a plan document, live objects, revision, roster (humans and agents), and visible templates. Pass refreshExisting to sync new linked work.\n\nRead at the start of each turn while a plan is active and pass the revision to plan_draft. Default reads do not mutate the revision.',
      inputSchema: {
        planId: planIdParam,
        refreshExisting: z
          .boolean()
          .optional()
          .describe('Sync newly linked existing work and edges into the rooted plan.'),
      },
      outputSchema: planReadOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        const loaded = await loadOwnedPlan(ownerOf(ctx), input.planId);
        const row = input.refreshExisting === true ? await refreshExistingWork(loaded) : loaded;
        return presentedPlanResult(row);
      }),
  );
}

/** Register plan_draft: apply a batch of ops against a revision. */
function registerPlanDraft(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    PLAN_TOOL_NAMES.draft,
    {
      title: 'Draft on the canvas',
      description:
        'Edit the plan in one batch of ops; it applies whole or not at all.\n\nAdd or update nodes (invent a short `ref`, name parents by ref), set fields, move a task, remove a draft node, add or remove a dependency, or apply a template. Generally start structured work from a fitting template returned by plan_start or plan_read. Read its body first. Add the node and apply_template before drafting its description; apply_template only copies missing fields. Use set_fields to write the filled-in Markdown using the template structure. A task’s parent is its project, or a feature task for an engineering subtask; subtasks go one level deep. A project sits under an initiative or program; `initiativeRefs` adds further initiatives, and a project given only `initiativeRefs` sits under the first. A dependency (`add_edge`) joins two projects or two tasks, and one that would close a cycle is refused. A refused parent or initiative lists the refs that would fit as its allowed values. Write a whole turn in one call so it lands together — a feature task and its subtasks belong in the same batch. Created nodes cannot be edited here; use `update` or `link` on the real object.',
      inputSchema: {
        planId: planIdParam,
        revision: z
          .number()
          .int()
          .min(0)
          .describe(
            'The revision you last read. A stale revision is refused; read again and retry.',
          ),
        ops: z.array(PlanOp).min(1).max(200),
      },
      outputSchema: {
        planId: z.string(),
        revision: z.number().int(),
        counts: planCountsSchema,
        added: z.array(z.string()),
        changed: z.array(z.string()),
        removed: z.array(z.string()),
      },
      _meta: { ...PRIVATE_DRAFT_META },
      annotations: PRIVATE_DRAFT_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const ownerUserId = ownerOf(ctx);
        const before = await loadOwnedPlan(ownerUserId, input.planId);
        const row = await patchPlan(ownerUserId, input.planId, {
          revision: input.revision,
          ops: input.ops,
        });
        return jsonResult({
          planId: row.id,
          revision: row.revision,
          counts: planCounts(row.document),
          ...describeChange(before.document, row.document),
        });
      }),
  );
}

interface PlanCommitInput {
  readonly planId: string;
  readonly refs: readonly string[];
  readonly withoutTemplateReason?: string | undefined;
  readonly withoutTemplateReasons?: Readonly<Record<string, string>> | undefined;
  readonly blueprintOptions?:
    Readonly<Record<string, z.infer<typeof BlueprintOptionInput>>> | undefined;
}

async function executePlanCommit(ctx: McpContext, input: PlanCommitInput) {
  const ownerUserId = ownerOf(ctx);
  const row = await loadOwnedPlan(ownerUserId, input.planId);
  if (row.status === 'archived') throw new NotFoundError('Plan not found');
  const actorCtx = await scopedActor(ctx, row.organizationId, 'work:write');
  await authorize(actorCtx, 'contribute', {
    kind: 'organization',
    id: row.organizationId,
    orgId: row.organizationId,
  });
  const selection = await requirePlanTemplateDecisions(
    row,
    { actorId: actorCtx.actorId, scopes: ctx.scopes },
    input.refs,
    input.withoutTemplateReason,
    input.withoutTemplateReasons,
  );
  if (selection) return selection;
  const result = await commitPlanNodes({
    row,
    refs: input.refs,
    actorId: actorCtx.actorId,
    origin: originFor(PLAN_TOOL_NAMES.commit),
    ...(input.blueprintOptions ? { blueprintOptions: input.blueprintOptions } : {}),
  });
  const created = result.placed.filter((item) => item.created).length;
  return jsonResult({
    planId: result.row.id,
    href: webUrl(planHref(result.row)),
    revision: result.row.revision,
    status: result.row.status,
    counts: planCounts(result.row.document),
    placed: result.placedDetails.map((entry) => ({
      ref: entry.ref,
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      href: entry.href,
      ...(entry.parent !== undefined ? { parent: entry.parent } : {}),
      created: entry.created,
    })),
    created,
    matched: result.placed.length - created,
    createdCounts: result.createdCounts,
    changeSetId: result.changeSetId,
  });
}

/** Register plan_commit: confirm part of the plan into real records. */
function registerPlanCommit(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    PLAN_TOOL_NAMES.commit,
    {
      title: 'Confirm part of a plan',
      description:
        'Create the named draft nodes as real work, in one transaction.\n\nDraft ancestors come along, and anything already there by that name is matched rather than duplicated. Call it only for a part the person has settled, and say what it will create. Generally apply relevant templates through plan_draft before confirmation. If eligible saved templates exist, untemplated nodes require withoutTemplateReason; otherwise confirmation returns choices without creating work.',
      inputSchema: {
        planId: planIdParam,
        refs: z.array(z.string()).min(1).max(200),
        withoutTemplateReason: templateDecisionFields.withoutTemplateReason.describe(
          'Fallback reason when untemplated nodes use freeform content.',
        ),
        withoutTemplateReasons: z
          .record(z.string(), z.string().trim().min(1).max(500))
          .optional()
          .describe('Per-ref reasons when untemplated nodes use freeform content.'),
        blueprintOptions: z
          .record(z.string(), BlueprintOptionInput)
          .optional()
          .describe('Per-ref blueprint choices, creationTeamId, or previewToken.'),
      },
      outputSchema: {
        planId: z.string(),
        href: z.string().describe('Clickable URL of the plan on the planning canvas.'),
        revision: z.number().int(),
        status: z.string(),
        counts: planCountsSchema,
        placed: z.array(McpPlanPlaced),
        created: z.number().int(),
        matched: z.number().int(),
        createdCounts: PlanCommitCounts.describe(
          'What was created, per kind, for the line you say back — subtasks counted apart from tasks.',
        ),
        changeSetId: z
          .string()
          .nullable()
          .describe('Pass to `undo` to take the whole commit back. Null when nothing was created.'),
      },
      _meta: widgetMeta(WIDGET.changeReport),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => runTool(() => executePlanCommit(ctx, input)),
  );
}

/** Which refs a batch added, changed, or removed, for the model's own bookkeeping. */
function describeChange(
  before: PlanDocument,
  after: PlanDocument,
): { added: string[]; changed: string[]; removed: string[] } {
  const previous = new Map(before.nodes.map((node) => [node.ref, JSON.stringify(node)]));
  const next = new Map(after.nodes.map((node) => [node.ref, JSON.stringify(node)]));
  const added: string[] = [];
  const changed: string[] = [];
  for (const [ref, serialized] of next) {
    const was = previous.get(ref);
    if (was === undefined) added.push(ref);
    else if (was !== serialized) changed.push(ref);
  }
  const removed = [...previous.keys()].filter((ref) => !next.has(ref));
  return { added, changed, removed };
}

/** Exported for the catalog's own tests: the kinds a plan node may take. */
export const PLAN_NODE_KINDS: readonly PlanNodeKind[] = PlanNodeKind.options;
