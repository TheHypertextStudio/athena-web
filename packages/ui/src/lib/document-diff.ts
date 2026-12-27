/**
 * `@docket/ui` — document-style (inline) diff builder that preserves fenced code blocks as
 * unified line-by-line diffs and falls back to removed/added blocks on heavy rewrites.
 */
import {
  DEFAULT_CONTEXT_LINES,
  MAX_LINE_LCS_CELLS,
  MAX_LINE_LCS_ITEMS,
  consumeChangedBlock,
  diffLines,
  diffSequence,
  diffWords,
  pairLineBlocks,
  splitLines,
  wordOverlap,
  type DiffLine,
  type DiffStats,
  type LineDiffOptions,
  type RawDiffOp,
  type WordDiffToken,
} from './text-diff';

/** One block in a document-style (inline) diff. */
export type DocumentDiffBlock =
  | { readonly kind: 'context'; readonly lines: readonly string[] }
  | { readonly kind: 'collapsed'; readonly lines: readonly string[] }
  | {
      readonly kind: 'inline';
      readonly tokens: readonly WordDiffToken[];
      readonly headingPrefix?: string | undefined;
    }
  | { readonly kind: 'removed'; readonly lines: readonly string[] }
  | { readonly kind: 'added'; readonly lines: readonly string[] }
  | {
      readonly kind: 'code';
      readonly lines: readonly DiffLine[];
      readonly language?: string | undefined;
    };

/** Result of computing a document-style diff with inline prose edits and line-by-line code blocks. */
export interface DocumentDiffResult {
  readonly blocks: readonly DocumentDiffBlock[];
  readonly stats: DiffStats;
  /** True when both sides match verbatim and end in an ellipsis from a legacy truncated excerpt. */
  readonly truncatedExcerptOnly: boolean;
}

const INLINE_OVERLAP_THRESHOLD = 0.3;
const FENCE_PATTERN = /^(\s*)(`{3,}|~{3,})(.*)$/;
const HEADING_PREFIX_PATTERN = /^(#{1,6}\s+)(.*)$/;
const WHITESPACE_ONLY_PATTERN = /^\s+$/;
const LEADING_WS_PATTERN = /^\s+/;
const TRAILING_WS_PATTERN = /\s+$/;

function commonLeadingPrefix(a: string, b: string): string {
  const leadA = LEADING_WS_PATTERN.exec(a)?.[0] ?? '';
  const leadB = LEADING_WS_PATTERN.exec(b)?.[0] ?? '';
  const limit = Math.min(leadA.length, leadB.length);
  let i = 0;
  while (i < limit && leadA[i] === leadB[i]) i += 1;
  return leadA.slice(0, i);
}

function commonTrailingSuffix(a: string, b: string): string {
  const trailA = TRAILING_WS_PATTERN.exec(a)?.[0] ?? '';
  const trailB = TRAILING_WS_PATTERN.exec(b)?.[0] ?? '';
  const limit = Math.min(trailA.length, trailB.length);
  let i = 0;
  while (i < limit && trailA[trailA.length - 1 - i] === trailB[trailB.length - 1 - i]) i += 1;
  return i > 0 ? trailA.slice(trailA.length - i) : '';
}

function coalesceWordTokens(tokens: readonly WordDiffToken[]): WordDiffToken[] {
  const out: WordDiffToken[] = [];
  for (const token of tokens) {
    if (token.text.length === 0) continue;
    const prev = out.at(-1);
    if (prev?.kind === token.kind) {
      out[out.length - 1] = { kind: prev.kind, text: prev.text + token.text };
    } else {
      out.push(token);
    }
  }
  return out;
}

function emitChangedPhrase(out: WordDiffToken[], run: readonly WordDiffToken[]): void {
  let removedText = '';
  let addedText = '';
  for (const token of run) {
    if (token.kind !== 'added') removedText += token.text;
    if (token.kind !== 'removed') addedText += token.text;
  }
  const lead = commonLeadingPrefix(removedText, addedText);
  if (lead.length > 0) {
    out.push({ kind: 'equal', text: lead });
    removedText = removedText.slice(lead.length);
    addedText = addedText.slice(lead.length);
  }
  const trail = commonTrailingSuffix(removedText, addedText);
  if (trail.length > 0) {
    removedText = removedText.slice(0, removedText.length - trail.length);
    addedText = addedText.slice(0, addedText.length - trail.length);
  }
  if (removedText.length > 0) out.push({ kind: 'removed', text: removedText });
  if (addedText.length > 0) out.push({ kind: 'added', text: addedText });
  if (trail.length > 0) out.push({ kind: 'equal', text: trail });
}

function findPhraseRunEnd(tokens: readonly WordDiffToken[], start: number): number {
  let end = start;
  let lastChanged = start;
  while (end < tokens.length) {
    const current = tokens[end];
    if (current === undefined) break;
    if (current.kind !== 'equal') {
      lastChanged = end;
      end += 1;
      continue;
    }
    if (WHITESPACE_ONLY_PATTERN.test(current.text)) {
      end += 1;
      continue;
    }
    break;
  }
  return lastChanged;
}

/**
 * Group adjacent changed words separated only by whitespace into single removed/added phrases so
 * inline prose diffs read naturally instead of alternating per word.
 */
function groupInlineTokens(tokens: readonly WordDiffToken[]): WordDiffToken[] {
  const out: WordDiffToken[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) break;
    if (token.kind === 'equal') {
      out.push(token);
      index += 1;
      continue;
    }
    const lastChanged = findPhraseRunEnd(tokens, index);
    emitChangedPhrase(out, tokens.slice(index, lastChanged + 1));
    index = lastChanged + 1;
  }
  return coalesceWordTokens(out);
}

function nextFenceMarker(active: string | null, line: string): string | null {
  if (active === null) {
    const open = FENCE_PATTERN.exec(line);
    return open?.[2] ?? null;
  }
  const fenceChar = active[0];
  if (!fenceChar) return active;
  const trimmed = line.trimStart();
  let count = 0;
  while (trimmed[count] === fenceChar) count += 1;
  if (count >= active.length && trimmed.slice(count).trim().length === 0) {
    return null;
  }
  return active;
}

function markFencedLines(lines: readonly string[]): boolean[] {
  const fenced: boolean[] = [];
  let active: string | null = null;
  for (const line of lines) {
    const wasInside = active !== null;
    const next = nextFenceMarker(active, line);
    const isBoundary = wasInside !== (next !== null);
    fenced.push(wasInside || isBoundary);
    active = next;
  }
  return fenced;
}

function tryBuildInlineBlock(oldLine: string, newLine: string): DocumentDiffBlock | null {
  const oldHeading = HEADING_PREFIX_PATTERN.exec(oldLine);
  const newHeading = HEADING_PREFIX_PATTERN.exec(newLine);
  if (oldHeading && newHeading) {
    const oldPrefix = oldHeading[1];
    const newPrefix = newHeading[1];
    const oldTitle = oldHeading[2] ?? '';
    const newTitle = newHeading[2] ?? '';
    if (oldPrefix !== undefined && oldPrefix === newPrefix) {
      if (wordOverlap(oldTitle, newTitle).ratio < INLINE_OVERLAP_THRESHOLD) return null;
      return {
        kind: 'inline',
        tokens: groupInlineTokens(diffWords(oldTitle, newTitle)),
        headingPrefix: oldPrefix,
      };
    }
  }
  if (oldHeading || newHeading) return null;
  if (wordOverlap(oldLine, newLine).ratio < INLINE_OVERLAP_THRESHOLD) return null;
  return { kind: 'inline', tokens: groupInlineTokens(diffWords(oldLine, newLine)) };
}

function flushPairBuffers(blocks: DocumentDiffBlock[], removed: string[], added: string[]): void {
  if (removed.length > 0) {
    blocks.push({ kind: 'removed', lines: [...removed] });
    removed.length = 0;
  }
  if (added.length > 0) {
    blocks.push({ kind: 'added', lines: [...added] });
    added.length = 0;
  }
}

function buildProseChangedBlocks(
  removedLines: readonly string[],
  addedLines: readonly string[],
): DocumentDiffBlock[] {
  if (removedLines.length === 0) return [{ kind: 'added', lines: [...addedLines] }];
  if (addedLines.length === 0) return [{ kind: 'removed', lines: [...removedLines] }];
  const blocks: DocumentDiffBlock[] = [];
  const pendingRemoved: string[] = [];
  const pendingAdded: string[] = [];
  const pairCount = Math.min(removedLines.length, addedLines.length);

  for (let i = 0; i < pairCount; i += 1) {
    const oldLine = removedLines[i];
    const newLine = addedLines[i];
    if (oldLine === undefined || newLine === undefined) continue;
    const inlineBlock = tryBuildInlineBlock(oldLine, newLine);
    if (inlineBlock) {
      flushPairBuffers(blocks, pendingRemoved, pendingAdded);
      blocks.push(inlineBlock);
    } else {
      pendingRemoved.push(oldLine);
      pendingAdded.push(newLine);
    }
  }
  pendingRemoved.push(...removedLines.slice(pairCount));
  pendingAdded.push(...addedLines.slice(pairCount));
  flushPairBuffers(blocks, pendingRemoved, pendingAdded);
  return blocks;
}

type AnnotatedSegment =
  | { readonly kind: 'context'; readonly line: string; readonly isCode: boolean }
  | {
      readonly kind: 'change';
      readonly removed: readonly string[];
      readonly added: readonly string[];
      readonly isCode: boolean;
    };

function hasFencedEntry(flags: readonly boolean[], start: number, count: number): boolean {
  for (let i = 0; i < count; i += 1) {
    if (flags[start + i]) return true;
  }
  return false;
}

function annotateOps(
  ops: readonly RawDiffOp<string>[],
  beforeFenced: readonly boolean[],
  afterFenced: readonly boolean[],
): AnnotatedSegment[] {
  const segments: AnnotatedSegment[] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  let index = 0;

  while (index < ops.length) {
    const op = ops[index];
    if (op === undefined) break;
    if (op.kind === 'equal') {
      const isCode = Boolean(beforeFenced[beforeIndex]) || Boolean(afterFenced[afterIndex]);
      segments.push({ kind: 'context', line: op.value, isCode });
      beforeIndex += 1;
      afterIndex += 1;
      index += 1;
      continue;
    }
    const block = consumeChangedBlock(ops, index);
    const isCode =
      hasFencedEntry(beforeFenced, beforeIndex, block.removed.length) ||
      hasFencedEntry(afterFenced, afterIndex, block.added.length);
    segments.push({ kind: 'change', removed: block.removed, added: block.added, isCode });
    beforeIndex += block.removed.length;
    afterIndex += block.added.length;
    index = block.nextIndex;
  }
  return segments;
}

function pushCodeLines(blocks: DocumentDiffBlock[], lines: readonly DiffLine[]): void {
  if (lines.length === 0) return;
  const previous = blocks.at(-1);
  if (previous?.kind === 'code') {
    blocks[blocks.length - 1] = { kind: 'code', lines: [...previous.lines, ...lines] };
  } else {
    blocks.push({ kind: 'code', lines: [...lines] });
  }
}

function pushContextLines(blocks: DocumentDiffBlock[], lines: readonly string[]): void {
  if (lines.length === 0) return;
  const previous = blocks.at(-1);
  if (previous?.kind === 'context') {
    blocks[blocks.length - 1] = { kind: 'context', lines: [...previous.lines, ...lines] };
  } else {
    blocks.push({ kind: 'context', lines: [...lines] });
  }
}

function appendContextItems(
  blocks: DocumentDiffBlock[],
  items: readonly { readonly line: string; readonly isCode: boolean }[],
): void {
  for (const item of items) {
    if (item.isCode) {
      pushCodeLines(blocks, [
        {
          kind: 'context',
          text: item.line,
          segments: item.line.length > 0 ? [{ kind: 'equal', text: item.line }] : [],
        },
      ]);
    } else {
      pushContextLines(blocks, [item.line]);
    }
  }
}

function emitContextRun(
  blocks: DocumentDiffBlock[],
  run: readonly { readonly line: string; readonly isCode: boolean }[],
  hasBefore: boolean,
  hasAfter: boolean,
  contextLines: number,
): void {
  const keepStart = hasBefore ? contextLines : 0;
  const keepEnd = hasAfter ? contextLines : 0;
  const hiddenCount = run.length - keepStart - keepEnd;
  if (hiddenCount > 1) {
    appendContextItems(blocks, run.slice(0, keepStart));
    blocks.push({
      kind: 'collapsed',
      lines: run.slice(keepStart, run.length - keepEnd).map((item) => item.line),
    });
    appendContextItems(blocks, run.slice(run.length - keepEnd));
  } else {
    appendContextItems(blocks, run);
  }
}

function segmentsToDocumentBlocks(
  segments: readonly AnnotatedSegment[],
  contextLines: number,
): DocumentDiffBlock[] {
  const blocks: DocumentDiffBlock[] = [];
  let index = 0;

  while (index < segments.length) {
    const segment = segments[index];
    if (segment === undefined) break;
    if (segment.kind === 'change') {
      if (segment.isCode) {
        pushCodeLines(blocks, pairLineBlocks(segment.removed, segment.added));
      } else {
        blocks.push(...buildProseChangedBlocks(segment.removed, segment.added));
      }
      index += 1;
      continue;
    }
    const run: { readonly line: string; readonly isCode: boolean }[] = [];
    const startIndex = index;
    while (index < segments.length) {
      const current = segments[index];
      if (current?.kind !== 'context') break;
      run.push({ line: current.line, isCode: current.isCode });
      index += 1;
    }
    emitContextRun(blocks, run, startIndex > 0, index < segments.length, contextLines);
  }

  return blocks;
}

function buildUnchangedDocumentBlocks(text: string): DocumentDiffBlock[] {
  if (text.length === 0) return [];
  const lines = splitLines(text);
  const fenced = markFencedLines(lines);
  const blocks: DocumentDiffBlock[] = [];
  for (const [index, line] of lines.entries()) {
    if (fenced[index]) {
      pushCodeLines(blocks, [
        {
          kind: 'context',
          text: line,
          segments: line.length > 0 ? [{ kind: 'equal', text: line }] : [],
        },
      ]);
    } else {
      pushContextLines(blocks, [line]);
    }
  }
  return blocks;
}

function isClosingFence(line: string, fenceMarker: string): boolean {
  const fenceChar = fenceMarker[0];
  if (!fenceChar) return false;
  const trimmed = line.trimStart();
  let count = 0;
  while (trimmed[count] === fenceChar) count += 1;
  return count >= fenceMarker.length && trimmed.slice(count).trim().length === 0;
}

function stripCodeFences(
  block: Extract<DocumentDiffBlock, { readonly kind: 'code' }>,
): DocumentDiffBlock {
  const lines = block.lines;
  const first = lines[0];
  if (first?.kind !== 'context') return block;
  const openMatch = FENCE_PATTERN.exec(first.text);
  const fenceMarker = openMatch?.[2];
  if (!fenceMarker) return block;
  const trimmedLanguage = openMatch[3]?.trim();
  const last = lines.at(-1);
  const dropLast =
    lines.length > 2 && last?.kind === 'context' && isClosingFence(last.text, fenceMarker);
  const end = dropLast ? lines.length - 1 : lines.length;
  if (end <= 1) return block;
  return {
    kind: 'code',
    lines: lines.slice(1, end),
    ...(trimmedLanguage ? { language: trimmedLanguage } : {}),
  };
}

function isBlankLine(line: string): boolean {
  return line.trim().length === 0;
}

function trimEdgeBlanks(
  lines: readonly string[],
  trimLeading: boolean,
  trimTrailing: boolean,
): readonly string[] {
  let start = 0;
  let end = lines.length;
  if (trimLeading) {
    while (start < end && isBlankLine(lines[start] ?? '')) start += 1;
  }
  if (trimTrailing) {
    while (end > start && isBlankLine(lines[end - 1] ?? '')) end -= 1;
  }
  return start < end ? lines.slice(start, end) : [];
}

function trimBlankContextLines(blocks: readonly DocumentDiffBlock[]): DocumentDiffBlock[] {
  const out: DocumentDiffBlock[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.kind !== 'context') {
      out.push(block);
      continue;
    }
    const trimmed = trimEdgeBlanks(
      block.lines,
      blocks[index - 1]?.kind !== 'context',
      blocks[index + 1]?.kind !== 'context',
    );
    if (trimmed.length > 0) {
      out.push({ kind: 'context', lines: trimmed });
    }
  }
  return out;
}

function finalizeDocumentBlocks(blocks: readonly DocumentDiffBlock[]): DocumentDiffBlock[] {
  const cleaned = blocks.map((block) => (block.kind === 'code' ? stripCodeFences(block) : block));
  return trimBlankContextLines(cleaned);
}

/**
 * Compute a document-style diff that renders prose changes inline while keeping fenced code blocks
 * in a unified line-by-line representation.
 *
 * Paragraphs whose word overlap falls below 30% fall back to a removed block followed by an added
 * block so heavy rewrites stay readable.
 *
 * @param before - The earlier text, or empty string when newly added.
 * @param after - The later text, or empty string when cleared.
 * @param options - Optional context collapsing configuration.
 * @returns Document diff blocks, summary stats matching {@link diffLines}, and truncated-excerpt flag.
 */
export function diffDocument(
  before: string,
  after: string,
  options: LineDiffOptions = {},
): DocumentDiffResult {
  const contextLines = options.contextLines ?? DEFAULT_CONTEXT_LINES;
  const lineResult = diffLines(before, after, options);

  if (before === after) {
    return {
      blocks: finalizeDocumentBlocks(buildUnchangedDocumentBlocks(before)),
      stats: lineResult.stats,
      truncatedExcerptOnly: lineResult.truncatedExcerptOnly,
    };
  }

  const beforeLines = before.length > 0 ? splitLines(before) : [];
  const afterLines = after.length > 0 ? splitLines(after) : [];
  const ops = diffSequence(beforeLines, afterLines, MAX_LINE_LCS_ITEMS, MAX_LINE_LCS_CELLS);
  const segments = annotateOps(ops, markFencedLines(beforeLines), markFencedLines(afterLines));

  return {
    blocks: finalizeDocumentBlocks(segmentsToDocumentBlocks(segments, contextLines)),
    stats: lineResult.stats,
    truncatedExcerptOnly: lineResult.truncatedExcerptOnly,
  };
}
