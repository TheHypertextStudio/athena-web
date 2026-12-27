/**
 * `@docket/ui` — pure, bounded word, line, and list diff helpers for Docket's diff UI.
 *
 * @remarks
 * Every surface that compares before/after text, scalars, or lists renders from this single module
 * so highlights, collapse thresholds, and word/line counts stay consistent across Task Activity,
 * the Stream, template previews, and agent session actions. Worst-case LCS matrix sizes are capped
 * so pasting huge text never stalls the browser.
 */

/** How a single diff token relates to the before and after versions. */
export type DiffTokenKind = 'equal' | 'added' | 'removed';

/** One run of unchanged, added, or removed text inside a line. */
export interface WordDiffToken {
  readonly kind: DiffTokenKind;
  readonly text: string;
}

/** Whether a line in a unified diff is unchanged context, added, or removed. */
export type DiffLineKind = 'context' | 'added' | 'removed';

/** One line of a unified diff with intra-line word highlight segments. */
export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
  readonly segments: readonly WordDiffToken[];
}

/** A visible run of diff lines or a collapsed run of unchanged context lines. */
export type DiffHunk =
  | { readonly kind: 'lines'; readonly lines: readonly DiffLine[] }
  | { readonly kind: 'collapsed'; readonly lines: readonly string[] };

/** Summary counts for a comparison between before and after values. */
export interface DiffStats {
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly wordsAdded: number;
  readonly wordsRemoved: number;
  readonly kind: 'added' | 'removed' | 'changed' | 'unchanged';
}

/** Result of computing a unified line diff with intra-line word highlights. */
export interface LineDiffResult {
  readonly hunks: readonly DiffHunk[];
  readonly stats: DiffStats;
  /** True when both sides match verbatim and end in an ellipsis from a legacy truncated excerpt. */
  readonly truncatedExcerptOnly: boolean;
}

/** Options controlling context collapsing in {@link diffLines}. */
export interface LineDiffOptions {
  /** Number of unchanged lines kept immediately before and after each change run. Defaults to 2. */
  readonly contextLines?: number;
}

/** One item in a list comparison. */
export interface ListDiffItem {
  readonly kind: DiffTokenKind;
  readonly value: string;
}

/** Internal constant shared with {@link diffDocument}. */
export const MAX_LINE_LCS_ITEMS = 400;
/** Internal constant shared with {@link diffDocument}. */
export const MAX_LINE_LCS_CELLS = 160_000;
/** Internal constant shared with {@link diffDocument}. */
export const DEFAULT_CONTEXT_LINES = 2;

const MAX_WORD_LCS_TOKENS = 500;
const MAX_WORD_LCS_CELLS = 250_000;

/** Internal raw edit operation shared with {@link diffDocument}. */
export interface RawDiffOp<T> {
  readonly kind: DiffTokenKind;
  readonly value: T;
}

/** Internal helper shared with {@link diffDocument}. */
export function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function countWords(text: string): number {
  const matches = text.match(/\S+/g);
  return matches ? matches.length : 0;
}

function isWhitespaceOnly(text: string): boolean {
  return /^\s+$/.test(text);
}

/** Trim common prefix and suffix from two sequences. */
function trimCommonEnds<T>(
  before: readonly T[],
  after: readonly T[],
): {
  readonly prefix: readonly T[];
  readonly midBefore: readonly T[];
  readonly midAfter: readonly T[];
  readonly suffix: readonly T[];
} {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }
  let end = 0;
  while (
    before.length - end > start &&
    after.length - end > start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  return {
    prefix: before.slice(0, start),
    midBefore: before.slice(start, before.length - end),
    midAfter: after.slice(start, after.length - end),
    suffix: before.slice(before.length - end),
  };
}

/** Compute an LCS diff over bounded middle slices, falling back to remove-all + add-all. */
export function diffSequence<T>(
  before: readonly T[],
  after: readonly T[],
  maxLength: number,
  maxCells: number,
): RawDiffOp<T>[] {
  const { prefix, midBefore, midAfter, suffix } = trimCommonEnds(before, after);
  const ops: RawDiffOp<T>[] = prefix.map((value) => ({ kind: 'equal', value }));
  const m = midBefore.length;
  const n = midAfter.length;

  if (m === 0 && n === 0) {
    return ops;
  }

  if (m > 0 && n > 0 && m <= maxLength && n <= maxLength && m * n <= maxCells) {
    ops.push(...lcsDiffOps(midBefore, midAfter));
  } else {
    for (const value of midBefore) ops.push({ kind: 'removed', value });
    for (const value of midAfter) ops.push({ kind: 'added', value });
  }

  for (const value of suffix) ops.push({ kind: 'equal', value });
  return ops;
}

/** Build the bottom-up DP LCS length table. */
function buildLcsTable<T>(before: readonly T[], after: readonly T[]): Int32Array {
  const m = before.length;
  const n = after.length;
  const stride = n + 1;
  const table = new Int32Array((m + 1) * stride);

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (before[i] === after[j]) {
        table[row + j] = (table[nextRow + j + 1] ?? 0) + 1;
      } else {
        table[row + j] = Math.max(table[nextRow + j] ?? 0, table[row + j + 1] ?? 0);
      }
    }
  }
  return table;
}

/** Standard bottom-up DP LCS producing minimal ordered edit operations. */
function lcsDiffOps<T>(before: readonly T[], after: readonly T[]): RawDiffOp<T>[] {
  const m = before.length;
  const n = after.length;
  const stride = n + 1;
  const table = buildLcsTable(before, after);
  const out: RawDiffOp<T>[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    const leftVal = before[i];
    const rightVal = after[j];
    if (leftVal === undefined || rightVal === undefined) break;
    if (leftVal === rightVal) {
      out.push({ kind: 'equal', value: leftVal });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * stride + j] ?? 0) >= (table[i * stride + j + 1] ?? 0)) {
      out.push({ kind: 'removed', value: leftVal });
      i += 1;
    } else {
      out.push({ kind: 'added', value: rightVal });
      j += 1;
    }
  }
  for (const value of before.slice(i)) out.push({ kind: 'removed', value });
  for (const value of after.slice(j)) out.push({ kind: 'added', value });
  return out;
}

/** Merge consecutive tokens of the same kind. */
function coalesceTokens(tokens: readonly WordDiffToken[]): WordDiffToken[] {
  const merged: WordDiffToken[] = [];
  for (const token of tokens) {
    if (token.text.length === 0) continue;
    const prev = merged.at(-1);
    if (prev?.kind === token.kind) {
      merged[merged.length - 1] = { kind: prev.kind, text: prev.text + token.text };
    } else {
      merged.push(token);
    }
  }
  return merged;
}

/** Bridge a single whitespace token surrounded by changed runs so phrases highlight cleanly. */
function bridgeWhitespaceGaps(tokens: readonly WordDiffToken[]): WordDiffToken[] {
  if (tokens.length < 3) return [...tokens];
  const bridged: WordDiffToken[] = [...tokens];
  for (let i = 1; i < bridged.length - 1; i += 1) {
    const prev = bridged[i - 1];
    const curr = bridged[i];
    const next = bridged[i + 1];
    if (
      prev &&
      curr &&
      next &&
      curr.kind === 'equal' &&
      isWhitespaceOnly(curr.text) &&
      prev.kind !== 'equal' &&
      next.kind !== 'equal' &&
      prev.kind === next.kind
    ) {
      bridged[i] = { kind: prev.kind, text: curr.text };
    }
  }
  return coalesceTokens(bridged);
}

/**
 * Compute an intra-line word diff while preserving exact whitespace.
 *
 * Concatenating all `equal` and `removed` tokens reproduces `before` verbatim, and concatenating
 * all `equal` and `added` tokens reproduces `after` verbatim.
 *
 * @param before - The earlier string.
 * @param after - The later string.
 * @returns Coalesced diff tokens with clean phrase-level highlights.
 */
export function diffWords(before: string, after: string): WordDiffToken[] {
  if (before === after) {
    return before.length > 0 ? [{ kind: 'equal', text: before }] : [];
  }
  const beforeTokens = before.match(/\S+|\s+/g) ?? [];
  const afterTokens = after.match(/\S+|\s+/g) ?? [];
  const ops = diffSequence(beforeTokens, afterTokens, MAX_WORD_LCS_TOKENS, MAX_WORD_LCS_CELLS);
  return coalesceTokens(ops.map((op) => ({ kind: op.kind, text: op.value })));
}

/** Measure normalized word overlap between two lines to decide whether to pair them for word diffing. */
export function wordOverlap(
  before: string,
  after: string,
): { readonly shared: number; readonly ratio: number } {
  const wordsA = new Set((before.match(/\S+/g) ?? []).map((word) => word.toLowerCase()));
  const wordsB = new Set((after.match(/\S+/g) ?? []).map((word) => word.toLowerCase()));
  if (wordsA.size === 0 || wordsB.size === 0) return { shared: 0, ratio: 0 };
  let shared = 0;
  for (const word of wordsA) {
    if (wordsB.has(word)) shared += 1;
  }
  return { shared, ratio: shared / Math.max(wordsA.size, wordsB.size) };
}

function buildUnpairedLine(text: string, kind: 'added' | 'removed'): DiffLine {
  return {
    kind,
    text,
    segments: text.length > 0 ? [{ kind, text }] : [],
  };
}

function tryPairLine(
  oldText: string,
  newText: string,
  singleReplacement: boolean,
): readonly [DiffLine, DiffLine] | null {
  const overlap = wordOverlap(oldText, newText);
  const shouldWordDiff = singleReplacement ? overlap.shared >= 1 : overlap.ratio >= 0.25;
  if (!shouldWordDiff) return null;
  const tokens = diffWords(oldText, newText);
  const removedSegments = bridgeWhitespaceGaps(
    coalesceTokens(tokens.filter((token) => token.kind !== 'added')),
  );
  const addedSegments = bridgeWhitespaceGaps(
    coalesceTokens(tokens.filter((token) => token.kind !== 'removed')),
  );
  return [
    { kind: 'removed', text: oldText, segments: removedSegments },
    { kind: 'added', text: newText, segments: addedSegments },
  ];
}

/** Pair removed and added line blocks with intra-line word highlights when similar enough. */
export function pairLineBlocks(
  removedLines: readonly string[],
  addedLines: readonly string[],
): DiffLine[] {
  const pairCount = Math.min(removedLines.length, addedLines.length);
  const singleReplacement = removedLines.length === 1 && addedLines.length === 1;
  const removedOutput: DiffLine[] = [];
  const addedOutput: DiffLine[] = [];

  for (const [i, oldText] of removedLines.entries()) {
    const newText = i < pairCount ? addedLines[i] : undefined;
    const paired = newText === undefined ? null : tryPairLine(oldText, newText, singleReplacement);
    if (paired) {
      removedOutput.push(paired[0]);
      addedOutput.push(paired[1]);
    } else {
      removedOutput.push(buildUnpairedLine(oldText, 'removed'));
    }
  }

  for (const newText of addedLines.slice(addedOutput.length)) {
    addedOutput.push(buildUnpairedLine(newText, 'added'));
  }

  return [...removedOutput, ...addedOutput];
}

/** Collect one contiguous run of non-equal line operations. */
export function consumeChangedBlock(
  ops: readonly RawDiffOp<string>[],
  startIndex: number,
): { readonly removed: string[]; readonly added: string[]; readonly nextIndex: number } {
  const removed: string[] = [];
  const added: string[] = [];
  let index = startIndex;
  while (index < ops.length) {
    const current = ops[index];
    if (current === undefined || current.kind === 'equal') break;
    if (current.kind === 'removed') removed.push(current.value);
    else added.push(current.value);
    index += 1;
  }
  return { removed, added, nextIndex: index };
}

function expandLineOps(ops: readonly RawDiffOp<string>[]): DiffLine[] {
  const lines: DiffLine[] = [];
  let index = 0;
  while (index < ops.length) {
    const op = ops[index];
    if (op === undefined) break;
    if (op.kind === 'equal') {
      lines.push({
        kind: 'context',
        text: op.value,
        segments: op.value.length > 0 ? [{ kind: 'equal', text: op.value }] : [],
      });
      index += 1;
      continue;
    }

    const block = consumeChangedBlock(ops, index);
    lines.push(...pairLineBlocks(block.removed, block.added));
    index = block.nextIndex;
  }
  return lines;
}

function collapseContextLines(lines: readonly DiffLine[], contextLines: number): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let pending: DiffLine[] = [];
  const flushPending = (): void => {
    if (pending.length > 0) {
      hunks.push({ kind: 'lines', lines: pending });
      pending = [];
    }
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) break;
    if (line.kind !== 'context') {
      pending.push(line);
      index += 1;
      continue;
    }

    let end = index;
    while (end < lines.length && lines[end]?.kind === 'context') {
      end += 1;
    }
    const run = lines.slice(index, end);
    const hasBefore = index > 0;
    const hasAfter = end < lines.length;
    const keepStart = hasBefore ? contextLines : 0;
    const keepEnd = hasAfter ? contextLines : 0;
    const hiddenCount = run.length - keepStart - keepEnd;

    if (hiddenCount > 1) {
      pending.push(...run.slice(0, keepStart));
      flushPending();
      hunks.push({
        kind: 'collapsed',
        lines: run.slice(keepStart, run.length - keepEnd).map((item) => item.text),
      });
      pending.push(...run.slice(run.length - keepEnd));
    } else {
      pending.push(...run);
    }
    index = end;
  }

  flushPending();
  return hunks;
}

function countSegmentWords(line: DiffLine, tokenKind: DiffTokenKind): number {
  let total = 0;
  for (const segment of line.segments) {
    if (segment.kind === tokenKind) total += countWords(segment.text);
  }
  return total;
}

function statsFromLines(lines: readonly DiffLine[], kind: DiffStats['kind']): DiffStats {
  let linesAdded = 0;
  let linesRemoved = 0;
  let wordsAdded = 0;
  let wordsRemoved = 0;

  for (const line of lines) {
    if (line.kind === 'added') {
      linesAdded += 1;
      wordsAdded += countSegmentWords(line, 'added');
    } else if (line.kind === 'removed') {
      linesRemoved += 1;
      wordsRemoved += countSegmentWords(line, 'removed');
    }
  }

  return { linesAdded, linesRemoved, wordsAdded, wordsRemoved, kind };
}

function allLinesAs(text: string, kind: 'added' | 'removed'): DiffLine[] {
  return splitLines(text).map((line) => ({
    kind,
    text: line,
    segments: line.length > 0 ? [{ kind, text: line }] : [],
  }));
}

/**
 * Compute a unified line diff with paired intra-line word highlights and collapsed unchanged runs.
 *
 * @param before - The earlier text, or empty string when newly added.
 * @param after - The later text, or empty string when cleared.
 * @param options - Optional context collapsing configuration.
 * @returns Hunks, summary stats, and whether the pair looks like an identical legacy truncated excerpt.
 */
export function diffLines(
  before: string,
  after: string,
  options: LineDiffOptions = {},
): LineDiffResult {
  const contextLines = options.contextLines ?? DEFAULT_CONTEXT_LINES;

  if (before === after) {
    const truncatedExcerptOnly = before.endsWith('…');
    const lines =
      before.length > 0
        ? splitLines(before).map((text) => ({
            kind: 'context' as const,
            text,
            segments: text.length > 0 ? [{ kind: 'equal' as const, text }] : [],
          }))
        : [];
    return {
      hunks: lines.length > 0 ? [{ kind: 'lines', lines }] : [],
      stats: { linesAdded: 0, linesRemoved: 0, wordsAdded: 0, wordsRemoved: 0, kind: 'unchanged' },
      truncatedExcerptOnly,
    };
  }

  if (before.length === 0) {
    const lines = allLinesAs(after, 'added');
    return {
      hunks: [{ kind: 'lines', lines }],
      stats: statsFromLines(lines, 'added'),
      truncatedExcerptOnly: false,
    };
  }

  if (after.length === 0) {
    const lines = allLinesAs(before, 'removed');
    return {
      hunks: [{ kind: 'lines', lines }],
      stats: statsFromLines(lines, 'removed'),
      truncatedExcerptOnly: false,
    };
  }

  const ops = diffSequence(
    splitLines(before),
    splitLines(after),
    MAX_LINE_LCS_ITEMS,
    MAX_LINE_LCS_CELLS,
  );
  const lines = expandLineOps(ops);
  const hunks = collapseContextLines(lines, contextLines);
  return {
    hunks,
    stats: statsFromLines(lines, 'changed'),
    truncatedExcerptOnly: false,
  };
}

/**
 * Compute lightweight summary statistics between two optional text values.
 *
 * @param before - The earlier value, or `null` when unset.
 * @param after - The later value, or `null` when cleared.
 * @returns Word/line addition and removal counts and the overall transition kind.
 */
export function computeDiffStats(before: string | null, after: string | null): DiffStats {
  const from = before ?? '';
  const to = after ?? '';
  if (from.length === 0 && to.length === 0) {
    return { linesAdded: 0, linesRemoved: 0, wordsAdded: 0, wordsRemoved: 0, kind: 'unchanged' };
  }
  if (from.length === 0) {
    return {
      linesAdded: splitLines(to).length,
      linesRemoved: 0,
      wordsAdded: countWords(to),
      wordsRemoved: 0,
      kind: 'added',
    };
  }
  if (to.length === 0) {
    return {
      linesAdded: 0,
      linesRemoved: splitLines(from).length,
      wordsAdded: 0,
      wordsRemoved: countWords(from),
      kind: 'removed',
    };
  }
  return diffLines(from, to).stats;
}

/**
 * Compare two lists of strings, preserving `before` order for equal and removed items followed by added items.
 *
 * @param before - The earlier list of values.
 * @param after - The later list of values.
 * @returns Ordered list items tagged as `equal`, `removed`, or `added`.
 */
export function diffList(before: readonly string[], after: readonly string[]): ListDiffItem[] {
  const afterCounts = new Map<string, number>();
  for (const item of after) {
    afterCounts.set(item, (afterCounts.get(item) ?? 0) + 1);
  }

  const result: ListDiffItem[] = [];
  const consumed = new Map<string, number>();

  for (const item of before) {
    const remaining = (afterCounts.get(item) ?? 0) - (consumed.get(item) ?? 0);
    if (remaining > 0) {
      result.push({ kind: 'equal', value: item });
      consumed.set(item, (consumed.get(item) ?? 0) + 1);
    } else {
      result.push({ kind: 'removed', value: item });
    }
  }

  const matched = new Map<string, number>(consumed);
  for (const item of after) {
    const used = matched.get(item) ?? 0;
    if (used > 0) {
      matched.set(item, used - 1);
    } else {
      result.push({ kind: 'added', value: item });
    }
  }

  return result;
}
