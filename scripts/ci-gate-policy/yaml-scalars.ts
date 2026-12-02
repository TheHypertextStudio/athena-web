/**
 * Narrow YAML lexical, line, scalar, and flow-collection helpers for the CI gate policy.
 *
 * @remarks
 * Leaf module in the `scripts/ci-gate-policy/` parser stack. Sibling {@link ./yaml-parser}
 * composes these primitives to decode block mappings, block sequences, and block scalars.
 */

/**
 * The value shapes the narrow YAML reader can produce.
 *
 * @remarks
 * Deliberately narrow: GitHub Actions workflows only ever need scalars, block
 * mappings, block sequences, flow collections, and block scalars. Anchors,
 * aliases, tags, multi-document streams, and complex keys are unsupported and
 * throw rather than parse incorrectly — a silent misparse here would weaken the
 * very gate this tool implements.
 */
export type YamlValue =
  string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

/** A physical line of a YAML document, retained verbatim. */
export interface YamlLine {
  /** Number of leading spaces. */
  readonly indent: number;
  /** The line with its leading indentation removed and trailing whitespace trimmed. */
  readonly body: string;
  /** 1-based line number in the source document, for error messages. */
  readonly lineNumber: number;
}

/** A decoded `key: rest` mapping line before its value is parsed. */
export interface MappingEntry {
  /** Decoded mapping key name. */
  readonly key: string;
  /** Raw trimmed remainder after `:`. */
  readonly rest: string;
}

const DOUBLE_QUOTE_ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  '0': '\0',
  '"': '"',
  '\\': '\\',
};

/** Advances from an opening quote at `start` to its matching closing quote index. */
function consumeQuotedSpan(text: string, start: number): number {
  const quote = text.charAt(start);
  for (let i = start + 1; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quote === '"' && char === '\\') {
      i += 1;
      continue;
    }
    if (char === quote) return i;
  }
  return text.length - 1;
}

/**
 * Strips a trailing `#` comment from a YAML scalar or structural line.
 *
 * @remarks
 * A `#` only opens a comment when it is at the start of the content or preceded
 * by whitespace, and when it is not inside a quoted scalar. `run: echo "a # b"`
 * and `key: url#fragment` therefore survive untouched. Block-scalar bodies never
 * pass through this function — they are consumed verbatim.
 *
 * @param body - Line content with indentation already removed
 * @returns The line content with any comment removed and trailing space trimmed
 */
export function stripComment(body: string): string {
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if (char === '"' || char === "'") {
      i = consumeQuotedSpan(body, i);
      continue;
    }
    if (char === '#' && (i === 0 || /\s/.test(body.charAt(i - 1)))) {
      return body.slice(0, i).trimEnd();
    }
  }
  return body.trimEnd();
}

/**
 * Reads a line by index.
 *
 * @remarks
 * `noUncheckedIndexedAccess` makes every array index optional. Every call site here
 * has already bounded its index, so the miss branch is a programming error rather
 * than a document-shape error — it throws with the index instead of being asserted
 * away, so a future refactor that breaks a bound fails loudly.
 *
 * @param lines - The document lines
 * @param index - Zero-based index to read
 * @returns The line at `index`
 * @throws {Error} When `index` is out of range
 */
export function lineAt(lines: readonly YamlLine[], index: number): YamlLine {
  const line = lines[index];
  if (line === undefined) throw new Error(`ci-gate-policy: no YAML line at index ${index}`);
  return line;
}

/**
 * Reports whether a line carries no structural content (blank or comment-only).
 *
 * @param line - Candidate YAML line
 * @returns `true` when stripping comments leaves an empty string
 */
export function isIgnorable(line: YamlLine): boolean {
  return stripComment(line.body).length === 0;
}

/**
 * Finds the index of the first content line in `[from, to)`.
 *
 * @param lines - Document lines
 * @param from - Inclusive start index
 * @param to - Exclusive end index
 * @returns Index of the first non-ignorable line, or `to` when none exists
 */
export function nextContentLine(lines: readonly YamlLine[], from: number, to: number): number {
  for (let i = from; i < to; i += 1) {
    if (!isIgnorable(lineAt(lines, i))) return i;
  }
  return to;
}

/**
 * Computes the exclusive end index of a child block indented past `indent`.
 *
 * @param lines - Document lines
 * @param start - First line index after the parent header
 * @param to - Exclusive end bound of the enclosing block
 * @param indent - Parent block indentation
 * @returns Exclusive end index of the child block
 */
export function childBlockEnd(
  lines: readonly YamlLine[],
  start: number,
  to: number,
  indent: number,
): number {
  let end = start;
  for (let i = start; i < to; i += 1) {
    const line = lineAt(lines, i);
    if (isIgnorable(line)) {
      end = i + 1;
      continue;
    }
    if (line.indent <= indent) break;
    end = i + 1;
  }
  return end;
}

/**
 * Determines the indentation of the first content line in `[from, to)`, defaulting to `indent + 2`.
 *
 * @param lines - Document lines
 * @param from - Inclusive start index
 * @param to - Exclusive end index
 * @param indent - Parent block indentation
 * @returns Child block indentation
 */
export function childIndent(
  lines: readonly YamlLine[],
  from: number,
  to: number,
  indent: number,
): number {
  const first = nextContentLine(lines, from, to);
  return first < to ? lineAt(lines, first).indent : indent + 2;
}

/** Unescapes a double-quoted YAML scalar, including its surrounding quotes. */
function unescapeDoubleQuoted(raw: string): string {
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner.charAt(i);
    if (char !== '\\') {
      out += char;
      continue;
    }
    const next = inner.charAt(i + 1);
    i += 1;
    out += DOUBLE_QUOTE_ESCAPES[next] ?? next;
  }
  return out;
}

/** Splits a flow collection body (`[…]` / `{…}` contents) on top-level commas. */
function splitFlowEntries(body: string): string[] {
  const entries: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if (char === '"' || char === "'") {
      i = consumeQuotedSpan(body, i);
      continue;
    }
    if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      entries.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = body.slice(start).trim();
  if (tail.length > 0) entries.push(tail);
  return entries;
}

/**
 * Splits `key: value` on the key/value separator, honouring quoted keys.
 *
 * @param body - A comment-stripped mapping line
 * @returns The key and the raw remainder, or `null` when the line is not a mapping entry
 */
export function splitMappingEntry(body: string): MappingEntry | null {
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if (char === '"' || char === "'") {
      i = consumeQuotedSpan(body, i);
      continue;
    }
    if (char === '[' || char === '{') return null;
    if (char !== ':') continue;
    if (i + 1 < body.length && body.charAt(i + 1) !== ' ') continue;
    const rawKey = body.slice(0, i).trim();
    if (rawKey.length === 0) return null;
    return { key: parseScalarText(rawKey) as string, rest: body.slice(i + 1).trim() };
  }
  return null;
}

/** Parses the interior of a YAML flow mapping (`{a: 1, b: 2}`). */
function parseFlowMapping(body: string): Record<string, YamlValue> {
  const map: Record<string, YamlValue> = {};
  for (const entry of splitFlowEntries(body)) {
    const split = splitMappingEntry(entry) ?? splitMappingEntry(`${entry} `);
    if (!split) continue;
    map[split.key] = parseScalarText(split.rest);
  }
  return map;
}

/** Decodes an unquoted non-collection scalar into boolean, null, number, or plain string. */
function parsePrimitiveScalar(text: string): YamlValue {
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~') return null;
  if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10);
  if (/^-?\d+\.\d+$/.test(text)) return Number.parseFloat(text);
  return text;
}

function isWrapped(text: string, open: string, close: string): boolean {
  return text.length >= 2 && text.startsWith(open) && text.endsWith(close);
}

/**
 * Parses a single YAML scalar (quoted, flow collection, boolean, number, null, or plain).
 *
 * @param text - The trimmed scalar text
 * @returns The decoded value
 */
export function parseScalarText(text: string): YamlValue {
  if (text.length === 0) return null;
  if (isWrapped(text, '"', '"')) return unescapeDoubleQuoted(text);
  if (isWrapped(text, "'", "'")) return text.slice(1, -1).replaceAll("''", "'");
  if (isWrapped(text, '[', ']')) {
    return splitFlowEntries(text.slice(1, -1)).map((entry) => parseScalarText(entry));
  }
  if (isWrapped(text, '{', '}')) return parseFlowMapping(text.slice(1, -1));
  return parsePrimitiveScalar(text);
}
