/**
 * `domain packages` — repairing a refused `docket-import/1` block into a draft plan.
 *
 * @remarks
 * A chatbot's export can break a rule Docket checks: an item with no title, a date written as
 * "next Friday", a task placed in a project the export never names, a dependency loop. Sending
 * the chatbot a fix request and pasting again is a round trip the person should not have to make
 * when Docket can read what was meant. So Docket repairs the block itself and says, per item, what
 * it changed, as plan checks the person reviews on the planning canvas, where every title, date
 * and placement is editable.
 *
 * Repairs keep the chatbot's intent where it can be read and drop only what cannot: a missing title
 * comes from the item's description; a missing kind is read from the export (an item that tasks
 * name as their project is a project); a date that does not parse is dropped and quoted in the
 * check; a broken parent leaves the task with the other loose tasks; a dependency on nothing, on a
 * different kind, or one that closes a loop is dropped. Ids are internal handles, so missing or
 * repeated ones are reassigned without a check. A block that is not JSON, or has no items, has
 * nothing to repair.
 */
import {
  CHAT_IMPORT_LOOSE_TASKS,
  DOCKET_IMPORT_FORMAT,
  DOCKET_IMPORT_MAX_ITEMS,
  DocketImport,
  docketImportJson,
  type DocketImportItem,
} from './contracts/chat-import';
import type { PlanNodeCheck } from './contracts/plan-draft';

/** A refused block made valid, with what the person should look at. */
export interface RepairedDocketImport {
  /** The block as it will be imported. */
  readonly value: DocketImport;
  /** What Docket changed, keyed by the repaired item's id; items with no checks are absent. */
  readonly checks: Readonly<Record<string, readonly PlanNodeCheck[]>>;
}

/** The longest title a plan node takes. */
const TITLE_MAX = 500;
/** How much of a description's first line becomes a missing title. */
const TITLE_FROM_DESCRIPTION_MAX = 120;
/** How much of an unreadable date the check quotes. */
const QUOTE_MAX = 40;
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const DESCRIPTION_MAX = 20_000;
const CONTEXT_MAX = 100_000;
const BLOCK_TITLE_MAX = 200;
const LABELS_MAX = 20;
const LABEL_MAX = 80;
const DEPENDS_MAX = 50;
const ESTIMATE_MAX = 100_000;

/**
 * What each check tells the person: what the chatbot sent, what Docket did about it, and what to
 * do on the canvas if Docket's guess is wrong.
 */
const NOTE = {
  kind: 'The chatbot didn’t say what this is, so it’s a task. If it’s a project, delete it and add a project.',
  titleFromDescription:
    'The chatbot gave no title, so this one is from the description. Edit it if it doesn’t fit.',
  titleMissing: 'The chatbot gave no title. Add one.',
  titleLong:
    'The chatbot’s title was too long, so it was shortened. Edit it if it no longer makes sense.',
  parentMissing: `The chatbot put this in a project it didn’t include, so it’s in ${CHAT_IMPORT_LOOSE_TASKS}. Drag it to the right project.`,
  parentTask: `The chatbot put this under another task, so it’s in ${CHAT_IMPORT_LOOSE_TASKS}. Drag it to the right project.`,
  dependencyMissing:
    'The chatbot made this wait on an item it didn’t include, so that link was removed. Add the right link if there is one.',
  dependencyLoop:
    'The chatbot’s links ran in a circle, so one was removed. Check what this waits on.',
} as const;

/** The check for a dependency between a task and a project, which Docket can't link. */
function kindMismatchNote(kind: string, other: string): string {
  return `A ${kind} can only wait on another ${kind}, so the chatbot’s link to a ${other} was removed. Add the right link if there is one.`;
}

/** One raw item and what has been read from it so far. */
interface RawItem {
  readonly index: number;
  readonly fields: Readonly<Record<string, unknown>>;
  /** The id the chatbot gave it, when that id was usable. */
  readonly rawId: string | null;
}

/** A plain object's entries, or null for anything else. */
function record(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

/** A trimmed non-empty string, or null. */
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The raw items of a block: its `items`, or the block itself when it is a bare list. */
function rawItems(json: unknown): unknown[] | null {
  const items: unknown = Array.isArray(json) ? json : record(json)?.['items'];
  if (!Array.isArray(items)) return null;
  const list: unknown[] = items;
  return list;
}

/** The items that are objects, with their usable ids. */
function readItems(items: readonly unknown[]): RawItem[] {
  return items.flatMap((raw, index) => {
    const fields = record(raw);
    if (!fields) return [];
    const id = text(fields['id']);
    return [{ index, fields, rawId: id !== null && ID_PATTERN.test(id) ? id : null }];
  });
}

/**
 * The id each item will carry: its own when usable and first, otherwise a fresh one that collides
 * with no id in the block. References resolve to the first item that used an id.
 */
function assignIds(items: readonly RawItem[]): { ids: string[]; byRawId: Map<string, number> } {
  const byRawId = new Map<string, number>();
  items.forEach((item, position) => {
    if (item.rawId !== null && !byRawId.has(item.rawId)) byRawId.set(item.rawId, position);
  });
  const taken = new Set(byRawId.keys());
  const ids = items.map((item, position) => {
    if (item.rawId !== null && byRawId.get(item.rawId) === position) return item.rawId;
    const base = item.rawId ?? `item-${String(item.index + 1)}`;
    let candidate = base;
    for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}-${String(n)}`;
    taken.add(candidate);
    return candidate;
  });
  return { ids, byRawId };
}

/** Each item's kind and whether Docket had to choose it. */
function readKinds(
  items: readonly RawItem[],
): { kind: DocketImportItem['kind']; guessed: boolean }[] {
  const parents = new Set(items.map((item) => text(item.fields['parent'])));
  return items.map((item) => {
    const kind = item.fields['kind'];
    if (kind === 'task' || kind === 'project') return { kind, guessed: false };
    // An item that other items name as their project reads as a project, so that is not a guess.
    if (item.rawId !== null && parents.has(item.rawId)) return { kind: 'project', guessed: false };
    return { kind: 'task', guessed: true };
  });
}

/** The first line of a description, without Markdown markers, short enough for a title. */
function titleFromDescription(description: string | null): string | null {
  const line = description
    ?.split('\n')
    .map((candidate) => candidate.replace(/^[\s#>*-]+/, '').trim())
    .find((candidate) => candidate.length > 0);
  if (!line) return null;
  if (line.length <= TITLE_FROM_DESCRIPTION_MAX) return line;
  const cut = line.slice(0, TITLE_FROM_DESCRIPTION_MAX);
  const space = cut.lastIndexOf(' ');
  return space > TITLE_FROM_DESCRIPTION_MAX / 2 ? cut.slice(0, space) : cut;
}

/** An item's title and the check it needs, if any. */
function readTitle(
  fields: Readonly<Record<string, unknown>>,
  kind: DocketImportItem['kind'],
): { title: string; check: string | null } {
  const title = text(fields['title']);
  if (title !== null && title.length <= TITLE_MAX) return { title, check: null };
  if (title !== null) return { title: title.slice(0, TITLE_MAX).trim(), check: NOTE.titleLong };
  const derived = titleFromDescription(text(fields['description']));
  if (derived !== null) return { title: derived, check: NOTE.titleFromDescription };
  return {
    title: kind === 'project' ? 'Untitled project' : 'Untitled task',
    check: NOTE.titleMissing,
  };
}

/** How a raw value reads in a check: strings as written, other values as JSON, cut short. */
function quote(value: unknown): string {
  const written = typeof value === 'string' ? value.trim() : JSON.stringify(value);
  return written.length <= QUOTE_MAX ? written : `${written.slice(0, QUOTE_MAX - 1)}…`;
}

/** A due date that reads as `YYYY-MM-DD` on the calendar, or null. */
function isoDate(value: unknown): string | null {
  const written = text(value);
  if (written === null || !/^\d{4}-\d{2}-\d{2}$/.test(written)) return null;
  const date = new Date(`${written}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(written) ? written : null;
}

/** The due date, and a check quoting what the chatbot wrote when it is not a date. */
function readDue(
  fields: Readonly<Record<string, unknown>>,
  kind: DocketImportItem['kind'],
): { due: string | null; check: string | null } {
  const raw = fields['due'];
  if (raw === undefined || raw === null || raw === '') return { due: null, check: null };
  const due = isoDate(raw);
  // A project's due date does not reach the plan, so an unreadable one is not worth a check.
  if (due !== null || kind === 'project') return { due, check: null };
  return { due: null, check: `The chatbot’s due date, “${quote(raw)}”, isn’t a date. Set one.` };
}

/** Label names as strings, trimmed, at most twenty; a lone string is one label. */
function readLabels(value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list
    .flatMap((label) => {
      const name = text(label);
      return name === null ? [] : [name.slice(0, LABEL_MAX)];
    })
    .slice(0, LABELS_MAX);
}

/** The estimate in whole minutes, or the chatbot's words for the description when unreadable. */
function readEstimate(value: unknown): { minutes: number | null; words: string | null } {
  if (value === undefined || value === null || value === '') return { minutes: null, words: null };
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return { minutes: Math.min(Math.round(value), ESTIMATE_MAX), words: null };
  }
  return { minutes: null, words: quote(value) };
}

/** The description, with an unreadable estimate kept as a line at its end. */
function readDescription(
  fields: Readonly<Record<string, unknown>>,
  estimateWords: string | null,
): string | null {
  const description = typeof fields['description'] === 'string' ? fields['description'] : '';
  const note = estimateWords === null ? '' : `Estimate: ${estimateWords}`;
  const joined = [description.trim(), note].filter((part) => part.length > 0).join('\n\n');
  return joined.length > 0 ? joined.slice(0, DESCRIPTION_MAX) : null;
}

/** Ids as a list: a lone string is one id. */
function idList(value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list.flatMap((entry) => {
    const id = text(entry);
    return id === null ? [] : [id];
  });
}

/** What the repair has decided about every item, by position. */
interface RepairState {
  readonly items: readonly RawItem[];
  readonly ids: readonly string[];
  readonly byRawId: ReadonlyMap<string, number>;
  readonly kinds: readonly DocketImportItem['kind'][];
  readonly checks: PlanNodeCheck[][];
}

/** A task's parent as a repaired id, or null with a check when it is not a project here. */
function readParent(state: RepairState, position: number): string | null {
  const raw = state.items[position]?.fields['parent'];
  if (raw === undefined || raw === null || raw === '') return null;
  if (state.kinds[position] === 'project') return null;
  const target = state.byRawId.get(text(raw) ?? '');
  if (target !== undefined && state.kinds[target] === 'project') return state.ids[target] ?? null;
  const note = target === undefined ? NOTE.parentMissing : NOTE.parentTask;
  state.checks[position]?.push({ field: 'placement', note });
  return null;
}

/** An item's dependencies as repaired ids, dropping and noting the ones that cannot link. */
function readDependsOn(state: RepairState, position: number): string[] {
  const kind = state.kinds[position];
  const notes = new Set<string>();
  const kept = new Set<string>();
  for (const ref of idList(state.items[position]?.fields['dependsOn'])) {
    const target = state.byRawId.get(ref);
    // An item that depends on itself says nothing, so that link is dropped without a check.
    if (target === position) continue;
    const other = target === undefined ? undefined : state.kinds[target];
    if (target === undefined) {
      notes.add(NOTE.dependencyMissing);
    } else if (other !== kind) {
      notes.add(kindMismatchNote(kind ?? 'task', other ?? 'task'));
    } else {
      kept.add(state.ids[target] ?? ref);
    }
  }
  for (const note of notes) state.checks[position]?.push({ field: 'dependencies', note });
  return [...kept].slice(0, DEPENDS_MAX);
}

/** One repaired item. */
function repairItem(state: RepairState, position: number): DocketImportItem {
  const fields = state.items[position]?.fields ?? {};
  const kind = state.kinds[position] ?? 'task';
  const checks = state.checks[position] ?? [];
  const title = readTitle(fields, kind);
  if (title.check !== null) checks.push({ field: 'title', note: title.check });
  const due = readDue(fields, kind);
  if (due.check !== null) checks.push({ field: 'dueDate', note: due.check });
  const estimate = readEstimate(fields['estimateMinutes']);
  const description = readDescription(fields, estimate.words);
  const labels = readLabels(fields['labels']);
  const dependsOn = readDependsOn(state, position);
  const optional = {
    description,
    parent: readParent(state, position),
    due: due.due,
    estimateMinutes: estimate.minutes,
    labels: labels.length === 0 ? null : labels,
    dependsOn: dependsOn.length === 0 ? null : dependsOn,
  };
  return {
    id: state.ids[position] ?? `item-${String(position + 1)}`,
    kind,
    title: title.title,
    ...withoutNulls(optional),
  };
}

/** The entries of `fields` that hold a value, so an item carries no empty keys. */
function withoutNulls<T extends Record<string, unknown>>(
  fields: T,
): { [K in keyof T]?: Exclude<T[K], null> } {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)) as {
    [K in keyof T]?: Exclude<T[K], null>;
  };
}

/**
 * Drop the dependency that closes each loop, noting it on the item that lost it.
 *
 * @returns the items with no dependency cycle.
 */
function breakLoops(items: DocketImportItem[], checks: PlanNodeCheck[][]): DocketImportItem[] {
  const position = new Map(items.map((item, index) => [item.id, index]));
  const state = new Map<string, 'visiting' | 'done'>();
  const result = [...items];
  const visit = (index: number): void => {
    const item = result[index];
    if (!item || state.get(item.id) === 'done') return;
    state.set(item.id, 'visiting');
    const kept = (item.dependsOn ?? []).filter((ref) => state.get(ref) !== 'visiting');
    const own = checks[index];
    if (kept.length < (item.dependsOn ?? []).length && own) {
      own.push({ field: 'dependencies', note: NOTE.dependencyLoop });
    }
    result[index] = withDependsOn(item, kept);
    for (const ref of kept) visit(position.get(ref) ?? -1);
    state.set(item.id, 'done');
  };
  result.forEach((_, index) => {
    visit(index);
  });
  return result;
}

/** The item with `dependsOn` replaced, and the key left off when there are none. */
function withDependsOn(item: DocketImportItem, dependsOn: readonly string[]): DocketImportItem {
  const { dependsOn: _previous, ...rest } = item;
  return dependsOn.length === 0 ? rest : { ...rest, dependsOn: [...dependsOn] };
}

/** The block's own title and context, cut to what the format allows. */
function blockFields(json: unknown): Pick<DocketImport, 'title' | 'context'> {
  const block = record(json) ?? {};
  const title = text(block['title']);
  const context = typeof block['context'] === 'string' ? block['context'] : null;
  return {
    ...(title === null ? {} : { title: title.slice(0, BLOCK_TITLE_MAX).trim() }),
    ...(context === null ? {} : { context: context.slice(0, CONTEXT_MAX) }),
  };
}

/**
 * Repair the last `docket-import` block in pasted text so it can open as a draft plan.
 *
 * @param pasted - The pasted answer.
 * @returns the repaired block and what the person should check per item, or null when the text has
 *   no block, the block is not JSON, or it holds no items (or more than the format allows).
 */
export function repairDocketImport(pasted: string): RepairedDocketImport | null {
  const json = docketImportJson(pasted);
  const raw = rawItems(json);
  if (raw === null) return null;
  const items = readItems(raw);
  if (items.length === 0 || items.length > DOCKET_IMPORT_MAX_ITEMS) return null;
  const { ids, byRawId } = assignIds(items);
  const kinds = readKinds(items);
  const checks: PlanNodeCheck[][] = kinds.map((kind) =>
    kind.guessed ? [{ field: 'kind', note: NOTE.kind }] : [],
  );
  const state: RepairState = { items, ids, byRawId, kinds: kinds.map((k) => k.kind), checks };
  const repaired = breakLoops(
    items.map((_, position) => repairItem(state, position)),
    checks,
  );
  const value = DocketImport.safeParse({
    format: DOCKET_IMPORT_FORMAT,
    ...blockFields(json),
    items: repaired,
  });
  if (!value.success) return null;
  const byId = Object.fromEntries(
    repaired.flatMap((item, position) => {
      const list = checks[position] ?? [];
      return list.length === 0 ? [] : [[item.id, list]];
    }),
  );
  return { value: value.data, checks: byId };
}
