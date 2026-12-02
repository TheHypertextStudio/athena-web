/**
 * Filesystem loaders for the launch compliance baseline and worker slice records.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { BASELINE_PATH, REPO_ROOT, SLICES_DIR } from './paths';
import { parseSlice } from './slice-parser';
import { SliceParseError, type LaunchRequirement, type LaunchSlice } from './types';

/**
 * Load the audited requirement baseline.
 *
 * @param baselinePath - Override for the baseline JSON path; defaults to {@link BASELINE_PATH}.
 * @returns every requirement, in the baseline's own order.
 */
export function loadRequirements(
  baselinePath: string = BASELINE_PATH,
): readonly LaunchRequirement[] {
  const parsed: unknown = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`${baselinePath} must contain a JSON array`);
  return parsed as readonly LaunchRequirement[];
}

/**
 * Load every slice file in a directory.
 *
 * @remarks
 * Files are loaded in sorted filename order so reconciliation is deterministic regardless of
 * the filesystem's directory ordering. A missing directory yields no slices — that is the
 * legitimate state before the first worker lands, not an error.
 *
 * Non-Markdown files are a hard error rather than silently skipped so a slice filed with the
 * wrong extension never goes missing without failing the gate.
 *
 * @param slicesDir - Override for the slices directory; defaults to {@link SLICES_DIR}.
 * @returns the parsed slices.
 * @throws {SliceParseError} When any slice file violates the contract, or when the directory holds
 * an entry the reconciler cannot read.
 */
export function loadSlices(slicesDir: string = SLICES_DIR): readonly LaunchSlice[] {
  let entries: readonly string[];
  try {
    entries = readdirSync(slicesDir);
  } catch {
    return [];
  }
  const sorted = [...entries].sort((a, b) => a.localeCompare(b));
  const unreadable = sorted.filter((name) => !name.endsWith('.md'));
  if (unreadable.length > 0) {
    throw new SliceParseError(
      relative(REPO_ROOT, slicesDir),
      `holds ${unreadable.map((name) => `"${name}"`).join(', ')}, which the reconciler cannot read. ` +
        'A slice record must be Markdown named <slice-id>.md — see docs/engineering/launch/README.md ' +
        '§ "The slice-file contract". Convert it or move it out of this directory.',
    );
  }
  return sorted.map((name) => {
    const absolute = join(slicesDir, name);
    return parseSlice(readFileSync(absolute, 'utf8'), relative(REPO_ROOT, absolute));
  });
}
