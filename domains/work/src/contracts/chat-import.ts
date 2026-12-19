/**
 * `domain packages` — the `docket-import/1` format a chatbot writes for Import from chat.
 *
 * @remarks
 * A person copies an export prompt into a chatbot that has no Docket access. The chatbot answers
 * in Markdown whose last block is a fenced code block tagged `docket-import` holding JSON in this
 * shape. Docket turns a valid block into a planning-canvas draft; nothing is created until the
 * person commits it. Items reference each other by local `id` only: `parent` places a task in a
 * project from the same block, and `dependsOn` names items of the same kind that must finish first.
 */
import { z } from 'zod';

/** The format tag every block carries. */
export const DOCKET_IMPORT_FORMAT = 'docket-import/1';
/** The fence info string that marks the block. */
export const DOCKET_IMPORT_FENCE = 'docket-import';
/** The most items one import may carry. */
export const DOCKET_IMPORT_MAX_ITEMS = 200;
/**
 * How many characters of text with no block Athena reads to draft one task from it. A pasted
 * conversation is usually longer; the rest is not read.
 */
export const CHAT_IMPORT_PROSE_READ_LIMIT = 4000;

/** One proposed task or project. */
export const DocketImportItem = z
  .object({
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_.-]+$/, 'Use letters, digits, ".", "_" or "-".')
      .describe('A handle unique within this import, such as "t1".'),
    kind: z.enum(['task', 'project']).describe('What the item becomes.'),
    title: z.string().trim().min(1).max(500).describe('A short, imperative title.'),
    description: z.string().max(20_000).optional().describe('Markdown detail and decisions.'),
    parent: z
      .string()
      .min(1)
      .optional()
      .describe('Tasks only: the `id` of a project in this import that contains it.'),
    due: z.iso
      .date()
      .optional()
      .describe('`YYYY-MM-DD`, only when the conversation stated the date.'),
    estimateMinutes: z
      .number()
      .int()
      .min(1)
      .max(100_000)
      .optional()
      .describe('Expected effort in minutes, only when stated.'),
    labels: z.array(z.string().trim().min(1).max(80)).max(20).optional().describe('Label names.'),
    dependsOn: z
      .array(z.string().min(1))
      .max(50)
      .optional()
      .describe('`id`s of items of the same kind that must finish first.'),
  })
  .strict()
  .meta({ id: 'DocketImportItem', description: 'One task or project proposed by a chatbot.' });
/** One {@link DocketImportItem}. */
export type DocketImportItem = z.infer<typeof DocketImportItem>;

/** A whole `docket-import/1` block, before the cross-item checks. */
const DocketImportShape = z
  .object({
    format: z.literal(DOCKET_IMPORT_FORMAT),
    title: z.string().trim().min(1).max(200).optional().describe('A name for the whole import.'),
    context: z
      .string()
      .max(100_000)
      .optional()
      .describe('A Markdown summary of the conversation, saved to the Library on commit.'),
    items: z.array(DocketImportItem).min(1).max(DOCKET_IMPORT_MAX_ITEMS),
  })
  .strict();

/** The validated block: item ids unique, references resolvable, and no dependency cycle. */
export const DocketImport = DocketImportShape.superRefine((value, ctx) => {
  for (const issue of crossItemIssues(value.items)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
}).meta({ id: 'DocketImport', description: 'A `docket-import/1` block.' });
/** One {@link DocketImport}. */
export type DocketImport = z.infer<typeof DocketImport>;

/** The cross-item rule a `reference` issue breaks, stable for callers that word their own copy. */
export const DOCKET_IMPORT_RULES = [
  'repeated-id',
  'project-parent',
  'parent-not-project',
  'unknown-dependency',
  'self-dependency',
  'dependency-kind',
  'dependency-cycle',
] as const;
/** One of {@link DOCKET_IMPORT_RULES}. */
export type DocketImportRule = (typeof DOCKET_IMPORT_RULES)[number];

/** One reason an import was rejected, naming the item it concerns. */
export interface DocketImportIssue {
  readonly path: (string | number)[];
  /** Docket's own explanation; for `shape` issues, the validator's message. */
  readonly message: string;
  /**
   * `json` when the block does not parse, `shape` when a field is missing or the wrong type, and
   * `reference` for Docket's cross-item rules (repeated ids, unknown parents, cycles).
   */
  readonly kind?: 'json' | 'shape' | 'reference';
  /** For `reference` issues, the rule the item breaks. */
  readonly rule?: DocketImportRule;
  /** For `reference` issues, the item `id` the rule concerns, as the chatbot wrote it. */
  readonly ref?: string;
}

/** The checks that need the whole item list. */
function crossItemIssues(items: readonly DocketImportItem[]): DocketImportIssue[] {
  const issues: DocketImportIssue[] = [];
  const byId = new Map<string, DocketImportItem>();
  items.forEach((item, index) => {
    if (byId.has(item.id)) {
      issues.push({
        path: ['items', index, 'id'],
        message: `Item id "${item.id}" is repeated.`,
        rule: 'repeated-id',
        ref: item.id,
      });
    }
    byId.set(item.id, item);
  });
  items.forEach((item, index) => {
    issues.push(...referenceIssues(item, index, byId));
  });
  if (issues.length === 0) issues.push(...cycleIssues(items, byId));
  return issues;
}

/** Problems with one item's `parent` and `dependsOn`. */
function referenceIssues(
  item: DocketImportItem,
  index: number,
  byId: ReadonlyMap<string, DocketImportItem>,
): DocketImportIssue[] {
  const issues: DocketImportIssue[] = [];
  if (item.parent !== undefined) {
    const parent = byId.get(item.parent);
    if (item.kind === 'project') {
      issues.push({
        path: ['items', index, 'parent'],
        message: 'A project has no parent.',
        rule: 'project-parent',
      });
    } else if (parent?.kind !== 'project') {
      issues.push({
        path: ['items', index, 'parent'],
        message: `"${item.parent}" is not a project in this import.`,
        rule: 'parent-not-project',
        ref: item.parent,
      });
    }
  }
  (item.dependsOn ?? []).forEach((ref, refIndex) => {
    const target = byId.get(ref);
    const path = ['items', index, 'dependsOn', refIndex];
    if (!target) {
      issues.push({ path, message: `No item has id "${ref}".`, rule: 'unknown-dependency', ref });
    } else if (ref === item.id) {
      issues.push({ path, message: 'An item cannot depend on itself.', rule: 'self-dependency' });
    } else if (target.kind !== item.kind) {
      issues.push({
        path,
        message: `A ${item.kind} can only depend on another ${item.kind}.`,
        rule: 'dependency-kind',
        ref,
      });
    }
  });
  return issues;
}

/** A dependency cycle, reported on the first item found on it. */
function cycleIssues(
  items: readonly DocketImportItem[],
  byId: ReadonlyMap<string, DocketImportItem>,
): DocketImportIssue[] {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 'done') return false;
    if (state.get(id) === 'visiting') return true;
    state.set(id, 'visiting');
    const cyclic = (byId.get(id)?.dependsOn ?? []).some(visit);
    state.set(id, 'done');
    return cyclic;
  };
  const index = items.findIndex((item) => visit(item.id));
  if (index === -1) return [];
  return [
    {
      path: ['items', index, 'dependsOn'],
      message: `"${items[index]?.id ?? ''}" is part of a dependency cycle.`,
      rule: 'dependency-cycle',
    },
  ];
}

/** The fields the reference checks read, from an item that failed the shape checks. */
interface LooseItem {
  readonly index: number;
  readonly id: string;
  readonly kind: 'task' | 'project' | null;
  readonly parent: unknown;
  readonly dependsOn: unknown;
}

/** Items with a usable `id`, read from a block that failed the shape checks. */
function looseItems(json: unknown): LooseItem[] {
  if (typeof json !== 'object' || json === null || !('items' in json)) return [];
  const items: unknown = json.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((raw: unknown, index): LooseItem[] => {
    if (typeof raw !== 'object' || raw === null) return [];
    const item: Record<string, unknown> = Object.fromEntries(Object.entries(raw));
    if (typeof item['id'] !== 'string') return [];
    const kind = item['kind'] === 'task' || item['kind'] === 'project' ? item['kind'] : null;
    return [{ index, id: item['id'], kind, parent: item['parent'], dependsOn: item['dependsOn'] }];
  });
}

/**
 * Unknown parents and dependencies in a block that also failed the shape checks, so one paste
 * reports every fix at once. Checks that need an item's kind run only when both kinds are known.
 */
function looseReferenceIssues(json: unknown): DocketImportIssue[] {
  const items = looseItems(json);
  const byId = new Map(items.map((item) => [item.id, item]));
  const issues: DocketImportIssue[] = [];
  for (const item of items) {
    if (typeof item.parent === 'string' && item.kind !== 'project') {
      const parent = byId.get(item.parent);
      if (!parent || parent.kind === 'task') {
        issues.push({
          path: ['items', item.index, 'parent'],
          message: `"${item.parent}" is not a project in this import.`,
          kind: 'reference',
          rule: 'parent-not-project',
          ref: item.parent,
        });
      }
    }
    const dependsOn: unknown = item.dependsOn;
    if (!Array.isArray(dependsOn)) continue;
    dependsOn.forEach((ref: unknown, refIndex) => {
      if (typeof ref !== 'string' || byId.has(ref)) return;
      issues.push({
        path: ['items', item.index, 'dependsOn', refIndex],
        message: `No item has id "${ref}".`,
        kind: 'reference',
        rule: 'unknown-dependency',
        ref,
      });
    });
  }
  return issues;
}

/** The item an issue concerns, or -1 for issues about the whole block. */
function itemIndex(issue: DocketImportIssue): number {
  const [root, index] = issue.path;
  return root === 'items' && typeof index === 'number' ? index : -1;
}

/** Order issues by the item they concern, so each item's fixes read together. */
function byItem(issues: readonly DocketImportIssue[]): DocketImportIssue[] {
  return [...issues].sort((a, b) => itemIndex(a) - itemIndex(b));
}

/** What {@link parseDocketImport} found in pasted text. */
export type DocketImportParse =
  | { readonly kind: 'block'; readonly value: DocketImport }
  | { readonly kind: 'invalid'; readonly issues: readonly DocketImportIssue[] }
  | { readonly kind: 'prose'; readonly text: string };

const FENCE = /^(`{3,}|~{3,})[ \t]*docket-import[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/gm;

/**
 * Find and validate the last `docket-import` block in a chatbot's answer.
 *
 * @param text - The pasted answer.
 * @returns the validated block, the reasons it is invalid, or the text as prose when it has no
 *   block.
 */
export function parseDocketImport(text: string): DocketImportParse {
  const blocks = [...text.matchAll(FENCE)];
  const last = blocks.at(-1);
  if (!last) return { kind: 'prose', text: text.trim() };
  let json: unknown;
  try {
    json = JSON.parse(last[2] ?? '');
  } catch {
    return {
      kind: 'invalid',
      issues: [{ path: [], message: 'The docket-import block is not valid JSON.', kind: 'json' }],
    };
  }
  // The cross-item checks run here rather than through `DocketImport`'s refinement, because a Zod
  // custom issue would drop the rule code and id that callers word their copy from.
  const shaped = DocketImportShape.safeParse(json);
  if (shaped.success) {
    const references = crossItemIssues(shaped.data.items);
    if (references.length === 0) return { kind: 'block', value: shaped.data };
    const issues = references.map((issue): DocketImportIssue => ({ ...issue, kind: 'reference' }));
    return { kind: 'invalid', issues: byItem(issues) };
  }
  const issues: DocketImportIssue[] = shaped.error.issues.map((issue) => ({
    path: issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part)),
    message: issue.message,
    kind: 'shape',
  }));
  // A malformed field fails the shape checks, so look for broken references in the raw block too.
  return { kind: 'invalid', issues: byItem([...issues, ...looseReferenceIssues(json)]) };
}
