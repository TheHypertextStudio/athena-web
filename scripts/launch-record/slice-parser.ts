/**
 * Strict YAML frontmatter and slice-contract parser for `docs/engineering/launch/slices/*.md`.
 */
import { namesSameAgent } from '../../packages/test-utils/tests/launch-policies/launch-record-schema';

import {
  LAUNCH_OUTCOMES,
  SliceParseError,
  type FrontmatterValue,
  type LaunchOutcome,
  type LaunchSlice,
} from './types';

interface ParsedHeader {
  readonly key: string;
  readonly inline: string;
}

interface BlockParseState {
  mode: 'none' | 'list' | 'map';
  readonly listItems: string[];
  readonly mapEntries: Record<string, string>;
}

interface BlockParseResult {
  readonly value: FrontmatterValue;
  readonly nextIndex: number;
}

interface SliceContractFields {
  readonly slice: string;
  readonly verifier: string;
  readonly requirementIds: readonly string[];
  readonly verifierArtifacts: readonly string[];
  readonly sourcePath: string;
}

/** Strip matching surrounding quotes from a YAML scalar. */
function unquote(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === "'" || first === '"') && first === last) return value.slice(1, -1);
  }
  return value;
}

/** Parse a YAML flow sequence (`[a, b, c]`) into its trimmed, unquoted members. */
function parseFlowList(raw: string): readonly string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (inner === '') return [];
  return inner.split(',').map((part) => unquote(part));
}

/** Validate opening and closing `---` fences and return the closing line index. */
function findFrontmatterEnd(lines: readonly string[], sourcePath: string): number {
  if (lines[0]?.trim() !== '---') {
    throw new SliceParseError(sourcePath, 'file must begin with a `---` frontmatter fence');
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) throw new SliceParseError(sourcePath, 'frontmatter fence is never closed');
  return end;
}

/** Parse a top-level `key: inline` frontmatter line and reject malformed or duplicate keys. */
function parseHeaderLine(
  line: string,
  lineNumber: number,
  parsed: Readonly<Record<string, FrontmatterValue>>,
  sourcePath: string,
): ParsedHeader {
  if (/^\s/.test(line)) {
    throw new SliceParseError(
      sourcePath,
      `unexpected indented line ${String(lineNumber)}: ${line}`,
    );
  }
  const colon = line.indexOf(':');
  if (colon === -1)
    throw new SliceParseError(sourcePath, `line ${String(lineNumber)} is not a key`);
  const key = line.slice(0, colon).trim();
  if (key === '') {
    throw new SliceParseError(sourcePath, `line ${String(lineNumber)} has an empty key`);
  }
  if (key in parsed) throw new SliceParseError(sourcePath, `duplicate key \`${key}\``);
  return { key, inline: line.slice(colon + 1).trim() };
}

/** Apply one indented block-form child line (`- item` or `sub: value`) to the accumulator. */
function applyBlockChild(
  body: string,
  state: BlockParseState,
  key: string,
  sourcePath: string,
): void {
  if (body.startsWith('- ')) {
    if (state.mode === 'map') {
      throw new SliceParseError(sourcePath, `\`${key}\` mixes list and map entries`);
    }
    state.mode = 'list';
    state.listItems.push(unquote(body.slice(2)));
    return;
  }
  const childColon = body.indexOf(':');
  if (childColon === -1) {
    throw new SliceParseError(sourcePath, `\`${key}\` has an unparseable entry: ${body}`);
  }
  if (state.mode === 'list') {
    throw new SliceParseError(sourcePath, `\`${key}\` mixes list and map entries`);
  }
  state.mode = 'map';
  const childKey = body.slice(0, childColon).trim();
  if (childKey in state.mapEntries) {
    throw new SliceParseError(sourcePath, `\`${key}\` repeats the entry \`${childKey}\``);
  }
  state.mapEntries[childKey] = unquote(body.slice(childColon + 1));
}

/** Parse a block-form list or one-level map starting at `startIndex`. */
function parseBlockValue(
  lines: readonly string[],
  startIndex: number,
  end: number,
  key: string,
  sourcePath: string,
): BlockParseResult {
  // Block form: either `  - item` entries or `  sub: value` entries, never both.
  const state: BlockParseState = { mode: 'none', listItems: [], mapEntries: {} };
  let index = startIndex;
  while (index < end) {
    const child = lines[index] ?? '';
    if (child.trim() === '') {
      index += 1;
      continue;
    }
    if (!/^\s/.test(child)) break;
    index += 1;
    applyBlockChild(child.trim(), state, key, sourcePath);
  }
  if (state.mode === 'none') throw new SliceParseError(sourcePath, `\`${key}\` has no value`);
  return {
    value: state.mode === 'map' ? state.mapEntries : state.listItems,
    nextIndex: index,
  };
}

/**
 * Parse the YAML frontmatter block of a slice file.
 *
 * @remarks
 * Deliberately a small strict parser rather than a YAML dependency: the slice contract is a
 * fixed, flat shape (scalars, one flow/block list per key, one single-level map), and a
 * strict reader that *rejects* anything outside that shape is a better gate than a permissive
 * one that silently accepts a malformed record. Anything unrecognized raises
 * {@link SliceParseError}.
 *
 * @param text - The full slice-file contents, starting with `---`.
 * @param sourcePath - Repo-relative path, used in error messages.
 * @returns the frontmatter keys mapped to scalars, string lists, or one-level string maps.
 * @throws {SliceParseError} When the block is absent, unterminated, or not in the fixed shape.
 */
export function parseFrontmatterBlock(
  text: string,
  sourcePath: string,
): Readonly<Record<string, FrontmatterValue>> {
  const lines = text.split('\n');
  const end = findFrontmatterEnd(lines, sourcePath);
  const parsed: Record<string, FrontmatterValue> = {};
  let index = 1;

  while (index < end) {
    const line = lines[index] ?? '';
    index += 1;
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const { key, inline } = parseHeaderLine(line, index, parsed, sourcePath);

    if (inline.startsWith('[') && inline.endsWith(']')) {
      parsed[key] = parseFlowList(inline);
    } else if (inline !== '') {
      parsed[key] = unquote(inline);
    } else {
      const block = parseBlockValue(lines, index, end, key, sourcePath);
      parsed[key] = block.value;
      index = block.nextIndex;
    }
  }
  return parsed;
}

/** Read a required scalar frontmatter field. */
function requireScalar(
  parsed: Readonly<Record<string, FrontmatterValue>>,
  key: string,
  sourcePath: string,
): string {
  const value = parsed[key];
  if (typeof value !== 'string' || value === '') {
    throw new SliceParseError(sourcePath, `\`${key}\` must be a non-empty scalar`);
  }
  return value;
}

/** Read a required list frontmatter field. */
function requireList(
  parsed: Readonly<Record<string, FrontmatterValue>>,
  key: string,
  sourcePath: string,
): readonly string[] {
  const value = parsed[key];
  if (!Array.isArray(value)) {
    throw new SliceParseError(sourcePath, `\`${key}\` must be a list`);
  }
  return value as readonly string[];
}

/** Narrow an arbitrary string to a {@link LaunchOutcome}. */
function asOutcome(value: string, sourcePath: string, id: string): LaunchOutcome {
  const found = LAUNCH_OUTCOMES.find((candidate) => candidate === value);
  if (!found) {
    throw new SliceParseError(
      sourcePath,
      `outcome for \`${id}\` is \`${value}\`; expected one of ${LAUNCH_OUTCOMES.join(' | ')}`,
    );
  }
  return found;
}

/** Enforce non-empty claim/artifact lists and independent verifier identity. */
function assertValidSliceContract(fields: SliceContractFields): void {
  const { slice, verifier, requirementIds, verifierArtifacts, sourcePath } = fields;
  if (requirementIds.length === 0) {
    throw new SliceParseError(sourcePath, '`requirementIds` must claim at least one requirement');
  }
  if (verifierArtifacts.length === 0) {
    throw new SliceParseError(
      sourcePath,
      '`verifierArtifacts` must name at least one artifact the verifier produced',
    );
  }
  if (namesSameAgent(slice, verifier)) {
    throw new SliceParseError(
      sourcePath,
      `\`verifier\` is "${verifier}", which names the same agent as the slice "${slice}" — ` +
        'GEN-09 requires a subagent other than the implementer',
    );
  }
}

/** Validate and normalize the `outcomes` map against `requirementIds`. */
function parseOutcomesMap(
  rawOutcomes: FrontmatterValue | undefined,
  requirementIds: readonly string[],
  sourcePath: string,
): Readonly<Record<string, LaunchOutcome>> {
  if (rawOutcomes === undefined || typeof rawOutcomes === 'string' || Array.isArray(rawOutcomes)) {
    throw new SliceParseError(sourcePath, '`outcomes` must be a map of requirement id to outcome');
  }
  const outcomeMap = rawOutcomes as Readonly<Record<string, string>>;
  const outcomes: Record<string, LaunchOutcome> = {};
  const seen = new Set<string>();

  for (const id of requirementIds) {
    if (seen.has(id)) throw new SliceParseError(sourcePath, `\`${id}\` is listed twice`);
    seen.add(id);
    const raw = outcomeMap[id];
    if (raw === undefined) {
      throw new SliceParseError(sourcePath, `\`${id}\` is claimed but has no \`outcomes\` entry`);
    }
    outcomes[id] = asOutcome(raw, sourcePath, id);
  }
  for (const id of Object.keys(outcomeMap)) {
    if (!seen.has(id)) {
      throw new SliceParseError(sourcePath, `\`outcomes\` names \`${id}\`, which is not claimed`);
    }
  }
  return outcomes;
}

/**
 * Parse one slice file into a {@link LaunchSlice}.
 *
 * @remarks
 * Enforces the slice contract beyond mere YAML validity: `requirementIds` must be non-empty,
 * every listed id must have an `outcomes` entry, and `outcomes` may not name an id the slice
 * did not list. These are the exact bookkeeping errors that let a requirement quietly go
 * unowned, so they are parse failures rather than warnings.
 *
 * @param text - The slice file's contents.
 * @param sourcePath - Repo-relative path, used in error messages.
 * @returns the parsed slice.
 * @throws {SliceParseError} When any part of the contract is violated.
 */
export function parseSlice(text: string, sourcePath: string): LaunchSlice {
  const parsed = parseFrontmatterBlock(text, sourcePath);
  const slice = requireScalar(parsed, 'slice', sourcePath);
  const branch = requireScalar(parsed, 'branch', sourcePath);
  const verification = requireScalar(parsed, 'verification', sourcePath);
  const verifier = requireScalar(parsed, 'verifier', sourcePath);
  const requirementIds = requireList(parsed, 'requirementIds', sourcePath);
  const filesChanged = requireList(parsed, 'filesChanged', sourcePath);
  const verifierArtifacts = requireList(parsed, 'verifierArtifacts', sourcePath);

  assertValidSliceContract({ slice, verifier, requirementIds, verifierArtifacts, sourcePath });
  const outcomes = parseOutcomesMap(parsed['outcomes'], requirementIds, sourcePath);

  return {
    slice,
    branch,
    requirementIds,
    outcomes,
    filesChanged,
    verification,
    verifier,
    verifierArtifacts,
    sourcePath,
  };
}
