/**
 * Narrow YAML block parser for GitHub Actions workflow files.
 *
 * @remarks
 * Builds on {@link ./yaml-scalars} to decode block scalars (`|`, `>`), block mappings,
 * and block sequences. Consumed by {@link ./workflow-model} and re-exported from the
 * top-level `scripts/ci-gate-policy.ts` entrypoint.
 */

import {
  childBlockEnd,
  childIndent,
  isIgnorable,
  lineAt,
  nextContentLine,
  parseScalarText,
  splitMappingEntry,
  stripComment,
  type MappingEntry,
  type YamlLine,
  type YamlValue,
} from './yaml-scalars';

type ChompingMode = 'strip' | 'keep' | 'clip';

interface BlockScalarResult {
  readonly value: string;
  readonly next: number;
}

interface BlockScalarSpan {
  readonly end: number;
  readonly bodyIndent: number;
}

interface MappingValueContext {
  readonly lines: readonly YamlLine[];
  readonly index: number;
  readonly end: number;
  readonly indent: number;
  readonly entry: MappingEntry;
}

function parseChompingMode(header: string): ChompingMode {
  if (header.includes('-')) return 'strip';
  if (header.includes('+')) return 'keep';
  return 'clip';
}

function collectBlockScalarSpan(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  parentIndent: number,
): BlockScalarSpan {
  let end = from;
  let bodyIndent = Number.POSITIVE_INFINITY;
  for (let i = from; i < to; i += 1) {
    const line = lineAt(lines, i);
    if (line.body.length === 0) {
      end = i + 1;
      continue;
    }
    if (line.indent <= parentIndent) break;
    bodyIndent = Math.min(bodyIndent, line.indent);
    end = i + 1;
  }
  // Trailing blank lines that are not followed by more body belong to the next node.
  while (end > from && lineAt(lines, end - 1).body.length === 0) end -= 1;
  return { end, bodyIndent };
}

function foldBlockLines(raw: readonly string[]): string {
  const parts: string[] = [];
  for (const line of raw) {
    if (line.length === 0) {
      parts.push('\n');
      continue;
    }
    parts.push(parts.length === 0 || parts.at(-1) === '\n' ? line : ` ${line}`);
  }
  return parts.join('');
}

function applyChomp(value: string, chomp: ChompingMode): string {
  if (chomp === 'strip') return value.replace(/\n+$/, '');
  if (chomp === 'clip') return `${value.replace(/\n+$/, '')}\n`;
  return `${value}\n`;
}

/**
 * Reads a block scalar (`|`, `>`, and their chomping variants) starting at `from`.
 *
 * @param lines - The whole document
 * @param from - Index of the first candidate body line
 * @param to - Exclusive end of the enclosing block
 * @param parentIndent - Indentation of the key that introduced the block scalar
 * @param header - The block-scalar header (`|`, `|-`, `>`, `>+`, …)
 * @returns The decoded string and the index just past the block body
 */
function readBlockScalar(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  parentIndent: number,
  header: string,
): BlockScalarResult {
  const { end, bodyIndent } = collectBlockScalarSpan(lines, from, to, parentIndent);
  if (end === from) return { value: '', next: from };

  const indent = Number.isFinite(bodyIndent) ? bodyIndent : parentIndent + 1;
  const raw = lines
    .slice(from, end)
    .map((line) =>
      line.body.length === 0 ? '' : ' '.repeat(Math.max(0, line.indent - indent)) + line.body,
    );

  const joined = header.startsWith('>') ? foldBlockLines(raw) : raw.join('\n');
  return { value: applyChomp(joined, parseChompingMode(header)), next: end };
}

function parseMappingValue(context: MappingValueContext): YamlValue {
  const { lines, index, end, indent, entry } = context;
  if (/^[|>][-+]?$/.test(entry.rest)) {
    return readBlockScalar(lines, index + 1, end, indent, entry.rest).value;
  }
  if (entry.rest.length === 0) {
    return end > index + 1
      ? parseBlock(lines, index + 1, end, childIndent(lines, index + 1, end, indent))
      : null;
  }
  // An inline value that is nonetheless followed by more-indented lines is either a
  // multi-line plain scalar (which every workflow in this repo writes as a block scalar
  // instead) or a typo. Both are rejected: silently swallowing those lines would let a
  // soft-failed step hide from this gate inside a misparsed node.
  const trailing = nextContentLine(lines, index + 1, end);
  if (trailing < end) {
    throw new Error(
      `Unexpected indentation at line ${lineAt(lines, trailing).lineNumber}: ` +
        `"${entry.key}" already has an inline value. Use a block scalar (| or >) for multi-line values.`,
    );
  }
  return parseScalarText(entry.rest);
}

/** Parses a block mapping whose entries sit at `indent`. */
function parseMapping(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  indent: number,
): YamlValue {
  const map: Record<string, YamlValue> = {};
  let i = from;
  while (i < to) {
    const line = lineAt(lines, i);
    if (isIgnorable(line)) {
      i += 1;
      continue;
    }
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new Error(`Unexpected indentation at line ${line.lineNumber}: ${line.body}`);
    }
    const body = stripComment(line.body);
    const entry = splitMappingEntry(body);
    if (!entry) {
      throw new Error(`Expected "key: value" at line ${line.lineNumber}: ${body}`);
    }
    const end = childBlockEnd(lines, i + 1, to, indent);
    map[entry.key] = parseMappingValue({ lines, index: i, end, indent, entry });
    i = end;
  }
  return map;
}

/** Parses a block sequence whose `-` markers sit at `indent`. */
function parseSequence(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  indent: number,
): YamlValue {
  const items: YamlValue[] = [];
  let i = from;
  while (i < to) {
    const line = lineAt(lines, i);
    if (isIgnorable(line)) {
      i += 1;
      continue;
    }
    if (line.indent < indent) break;
    const body = stripComment(line.body);
    if (!(body === '-' || body.startsWith('- '))) {
      throw new Error(`Expected a sequence item at line ${line.lineNumber}: ${body}`);
    }
    const end = childBlockEnd(lines, i + 1, to, indent);
    const rest = body.slice(1).trim();
    if (rest.length === 0) {
      items.push(
        end > i + 1 ? parseBlock(lines, i + 1, end, childIndent(lines, i + 1, end, indent)) : null,
      );
    } else {
      const inlineIndent = line.indent + (body.length - body.slice(1).trimStart().length);
      const inline: YamlLine = { indent: inlineIndent, body: rest, lineNumber: line.lineNumber };
      const merged = [inline, ...lines.slice(i + 1, end)];
      items.push(parseBlock(merged, 0, merged.length, inlineIndent));
    }
    i = end;
  }
  return items;
}

/** Parses the block spanning `[from, to)` at the given indentation. */
function parseBlock(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  indent: number,
): YamlValue {
  const first = nextContentLine(lines, from, to);
  if (first >= to) return null;
  const head = stripComment(lineAt(lines, first).body);
  if (head === '-' || head.startsWith('- ')) return parseSequence(lines, first, to, indent);
  if (splitMappingEntry(head) !== null) return parseMapping(lines, first, to, indent);
  // A bare scalar block: a sequence item like `- opened`, or a plain multi-line scalar,
  // which YAML folds onto one line.
  const text = lines
    .slice(first, to)
    .filter((line) => !isIgnorable(line))
    .map((line) => stripComment(line.body))
    .join(' ');
  return parseScalarText(text);
}

/**
 * Parses a single-document YAML string into plain JavaScript values.
 *
 * @remarks
 * Supports exactly the subset GitHub Actions workflows use: block mappings, block
 * sequences, block scalars with chomping indicators, flow sequences/mappings,
 * quoted and plain scalars, and comments. Anything outside that subset raises,
 * which is the safe failure mode for a gate: an unreadable workflow is reported
 * rather than silently passed.
 *
 * @param source - The YAML document text
 * @returns The decoded document
 * @throws {Error} When the document uses unsupported syntax or inconsistent indentation
 */
export function parseYaml(source: string): YamlValue {
  const lines: YamlLine[] = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((raw, index) => {
      const trimmedEnd = raw.trimEnd();
      const indent = trimmedEnd.length - trimmedEnd.trimStart().length;
      return { indent, body: trimmedEnd.slice(indent), lineNumber: index + 1 };
    });
  const first = nextContentLine(lines, 0, lines.length);
  if (first >= lines.length) return null;
  return parseBlock(lines, 0, lines.length, lineAt(lines, first).indent);
}
