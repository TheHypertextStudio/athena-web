/**
 * Import from chat: turn a chatbot's answer into a planning-canvas draft.
 *
 * @remarks
 * A person copies the export prompt into a chatbot that has no Docket access and pastes the answer
 * back. A `docket-import/1` block becomes a plan draft holding every item, its hierarchy and its
 * dependencies. A block that breaks a rule is repaired rather than refused: Docket fills or drops
 * what it can't use, and each item it changed carries plan checks the person reviews on the
 * canvas. Text with no block goes through Athena's task drafting and becomes a one-task draft; MCP
 * clients use this, and the web dialog never sends text without a block. That text is often a raw
 * conversation that can hold private material, so it is only read to draft the task: the draft
 * holds Athena's task, and the pasted text is not kept. Nothing exists in the workspace until the
 * person commits the draft on the canvas, and a block that is not JSON writes nothing at all.
 *
 * A plan's structure needs an initiative at the root and a project around every task, so the draft
 * gets an initiative named after the import, whose description holds the conversation summary
 * (`context`), and a "Tasks from chat" project for tasks the chatbot did not place in a project.
 * The person can rename, move or drop any of them before committing.
 */
import { db, label } from '@docket/db';
import { OrganizationId } from '@docket/identity-access/ids';
import {
  CHAT_IMPORT_LOOSE_TASKS,
  CHAT_IMPORT_PROSE_READ_LIMIT,
  parseDocketImport,
  type DocketImport,
} from '@docket/work/chat-import-contract';
import { repairDocketImport } from '@docket/work/chat-import-repair';
import type { PlanDocumentOp, PlanNodeCheck, PlanOp } from '@docket/work/plan-draft-contract';
import { LabelId } from '@docket/work/ids';
import type { TaskSynthesizer } from '@docket/work/task-drafting';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError, ValidationError } from '../error';
import { createOrReopenPlan, ownerActorInOrg, patchPlan, planHref } from '../lib/plan-draft/store';
import { withAiUsage } from './usage-cost/direct-calls';

/** The draft's root initiative node. */
const ROOT = 'chat-import';
/** The project that holds tasks the chatbot left outside any project. */
const LOOSE_TASKS = 'chat-import-tasks';
/** The most ops one plan patch accepts. */
const OPS_PER_PATCH = 200;

/** Input to {@link importFromChat}. */
export interface ChatImportInput {
  readonly ownerUserId: string;
  readonly organizationId: string;
  /** The pasted chatbot answer. */
  readonly text: string;
  /** Athena's task drafting, used when the answer has no block. */
  readonly synthesizer: TaskSynthesizer;
}

/** What {@link importFromChat} made. */
export const ChatImportResult = z.object({
  planId: z.string(),
  href: z.string().describe('The planning canvas where the draft waits for review.'),
  source: z
    .enum(['block', 'prose'])
    .describe('`block` when a docket-import block was read; `prose` when Athena drafted it.'),
  items: z.number().int().describe('Tasks and projects proposed.'),
  toCheck: z
    .number()
    .int()
    .describe('Items Docket repaired, each marked on the canvas with what it changed.'),
});
/** One {@link ChatImportResult}. */
export type ChatImportResult = z.infer<typeof ChatImportResult>;

/**
 * Read a pasted chatbot answer into a new plan draft.
 *
 * @param input - The owner, workspace, pasted text and task drafting port.
 * @returns the draft's id and canvas link.
 * @throws {ValidationError} When the answer's block is not JSON or holds no items (each issue
 *   names the problem), or the answer is empty. Nothing is written.
 * @throws {NotFoundError} When the owner is not a member of the workspace.
 */
export async function importFromChat(input: ChatImportInput): Promise<ChatImportResult> {
  if ((await ownerActorInOrg(input.ownerUserId, input.organizationId)) === null) {
    throw new NotFoundError('Workspace not found');
  }
  const { block, checks, source } = await readAnswer(input);
  const labels = await labelIdsByName(input.organizationId);
  const plan = await createOrReopenPlan(input.ownerUserId, {
    organizationId: OrganizationId.parse(input.organizationId),
    title: block.title ?? 'Imported from chat',
  });
  const ops = planOps(block, checks, labels);
  let revision = plan.revision;
  for (let start = 0; start < ops.length; start += OPS_PER_PATCH) {
    const next = await patchPlan(input.ownerUserId, plan.id, {
      revision,
      ops: ops.slice(start, start + OPS_PER_PATCH),
    });
    revision = next.revision;
  }
  return {
    planId: plan.id,
    href: planHref(plan),
    source,
    items: block.items.length,
    toCheck: Object.keys(checks).length,
  };
}

/** An answer read into a block, with the checks a repair left on its items. */
interface ReadAnswer {
  readonly block: DocketImport;
  readonly checks: Readonly<Record<string, readonly PlanNodeCheck[]>>;
  readonly source: ChatImportResult['source'];
}

/** Read the pasted answer: its block, its block repaired, or a task Athena drafts from it. */
async function readAnswer(input: ChatImportInput): Promise<ReadAnswer> {
  const parsed = parseDocketImport(input.text);
  if (parsed.kind === 'block') return { block: parsed.value, checks: {}, source: 'block' };
  if (parsed.kind === 'invalid') {
    const repaired = repairDocketImport(input.text);
    if (repaired) return { block: repaired.value, checks: repaired.checks, source: 'block' };
    throw new ValidationError(
      parsed.issues.map((issue) => ({ message: issue.message, path: issue.path })),
    );
  }
  if (parsed.text.length === 0) {
    throw new ValidationError([{ message: 'Paste the chatbot’s answer.', path: ['text'] }]);
  }
  return { block: await draftFromProse(input, parsed.text), checks: {}, source: 'prose' };
}

/** Draft one task from prose with Athena's task drafting. */
async function draftFromProse(input: ChatImportInput, text: string): Promise<DocketImport> {
  const firstLine = text.split('\n', 1)[0]?.slice(0, 200) ?? '';
  const draft = await withAiUsage(
    { source: 'chat_import', userId: input.ownerUserId, organizationId: input.organizationId },
    () =>
      input.synthesizer.synthesize({
        subject: firstLine,
        snippet: text.slice(0, CHAT_IMPORT_PROSE_READ_LIMIT),
        sender: 'a pasted chat',
      }),
  );
  return {
    format: 'docket-import/1',
    title: 'Imported from chat',
    items: [
      {
        id: 't1',
        kind: 'task',
        title: draft.title,
        ...(draft.description ? { description: draft.description } : {}),
        ...(draft.dueDate ? { due: draft.dueDate.slice(0, 10) } : {}),
      },
    ],
  };
}

/** The workspace's labels, keyed by lowercased name. Team labels are left to the canvas. */
async function labelIdsByName(organizationId: string): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .select({ id: label.id, name: label.name })
    .from(label)
    .where(and(eq(label.organizationId, organizationId), isNull(label.teamId)))
    .orderBy(sql`${label.name}`);
  return new Map(rows.map((row) => [row.name.toLowerCase(), row.id]));
}

/** One imported item and the checks its repair left, if any. */
type ImportItem = DocketImport['items'][number] & { readonly checks?: readonly PlanNodeCheck[] };

/** An item's description plus the details the plan has no field for. */
function describe(item: ImportItem, unknownLabels: readonly string[]): string | undefined {
  const notes = [
    item.estimateMinutes === undefined ? null : `Estimate: ${String(item.estimateMinutes)} minutes`,
    unknownLabels.length === 0 ? null : `Labels from chat: ${unknownLabels.join(', ')}`,
  ].filter((note): note is string => note !== null);
  const parts = [item.description?.trim(), notes.join('\n')].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length === 0 ? undefined : parts.join('\n\n');
}

/** The `upsert_node` op for one imported item. */
function itemOp(item: ImportItem, labels: ReadonlyMap<string, string>): PlanOp {
  const names = item.labels ?? [];
  const labelIds = names.flatMap((name) => {
    const id = labels.get(name.toLowerCase());
    return id === undefined ? [] : [LabelId.parse(id)];
  });
  const unknown = names.filter((name) => !labels.has(name.toLowerCase()));
  const description = describe(item, unknown);
  const parentRef = item.kind === 'project' ? ROOT : (item.parent ?? LOOSE_TASKS);
  return {
    op: 'upsert_node',
    node: {
      ref: item.id,
      kind: item.kind,
      parentRef,
      fields: {
        title: item.title,
        ...(description === undefined ? {} : { description }),
        ...(item.kind === 'task' && item.due ? { dueDate: item.due } : {}),
        ...(labelIds.length > 0 ? { labelIds } : {}),
      },
    },
  };
}

/**
 * The items with each one after everything it depends on, otherwise in the chatbot's order.
 *
 * @remarks
 * The canvas lists a project's tasks in document order and draws a dependency from the bottom of
 * the blocker to the top of the task it blocks. A chatbot that lists a task before its blocker
 * would otherwise draw that arrow back up through both rows. Validation and repair both leave the
 * export free of cycles; the path guard only keeps this from looping if one ever got through.
 *
 * @param items - The export's items, ids already renamed.
 * @returns the same items, blockers first.
 */
function blockersFirst(items: readonly ImportItem[]): ImportItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const placed = new Set<string>();
  const ordered: ImportItem[] = [];
  const place = (item: ImportItem, path: ReadonlySet<string>): void => {
    if (placed.has(item.id) || path.has(item.id)) return;
    const next = new Set(path).add(item.id);
    for (const id of item.dependsOn ?? []) {
      const blocker = byId.get(id);
      if (blocker) place(blocker, next);
    }
    placed.add(item.id);
    ordered.push(item);
  };
  for (const item of items) place(item, new Set());
  return ordered;
}

/**
 * The ops that build the draft: root initiative, projects, the loose-task project when needed,
 * tasks, dependency edges, then the checks Docket's repairs left, so every chunk of
 * {@link OPS_PER_PATCH} is valid on its own.
 */
function planOps(
  block: DocketImport,
  checks: ReadAnswer['checks'],
  labels: ReadonlyMap<string, string>,
): PlanDocumentOp[] {
  const reserved = new Set([ROOT, LOOSE_TASKS]);
  const rename = (id: string): string => (reserved.has(id) ? `item-${id}` : id);
  const items: ImportItem[] = block.items.map((item) => ({
    ...item,
    ...(checks[item.id] === undefined ? {} : { checks: checks[item.id] }),
    id: rename(item.id),
    ...(item.parent === undefined ? {} : { parent: rename(item.parent) }),
    ...(item.dependsOn === undefined ? {} : { dependsOn: item.dependsOn.map(rename) }),
  }));
  const ordered = blockersFirst(items);
  const projects = ordered.filter((item) => item.kind === 'project');
  const tasks = ordered.filter((item) => item.kind === 'task');
  const loose = tasks.some((item) => item.parent === undefined);
  const root: PlanOp = {
    op: 'upsert_node',
    node: {
      ref: ROOT,
      kind: 'initiative',
      parentRef: null,
      fields: {
        title: block.title ?? 'Imported from chat',
        ...(block.context?.trim() ? { description: block.context.trim() } : {}),
      },
    },
  };
  const looseProject: PlanOp[] = loose
    ? [
        {
          op: 'upsert_node',
          node: {
            ref: LOOSE_TASKS,
            kind: 'project',
            parentRef: ROOT,
            fields: { title: CHAT_IMPORT_LOOSE_TASKS },
          },
        },
      ]
    : [];
  const edges: PlanOp[] = items.flatMap((item) =>
    (item.dependsOn ?? []).map((from) => ({
      op: 'add_edge' as const,
      fromRef: from,
      toRef: item.id,
    })),
  );
  // Checks go last: adding an edge settles the dependency checks on both of its ends.
  const checkOps: PlanDocumentOp[] = items.flatMap((item) =>
    item.checks === undefined ? [] : [{ op: 'set_checks', ref: item.id, checks: item.checks }],
  );
  return [
    root,
    ...projects.map((item) => itemOp(item, labels)),
    ...looseProject,
    ...tasks.map((item) => itemOp(item, labels)),
    ...edges,
    ...checkOps,
  ];
}
