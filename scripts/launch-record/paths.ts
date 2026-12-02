/**
 * Canonical filesystem paths used by the launch-record ledger.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolved two levels up from `scripts/launch-record/paths.ts` rather than the caller's cwd.
/** Repository root, resolved from this module rather than the caller's cwd. */
export const REPO_ROOT: string = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The audited requirement baseline. Read-only: no tool in this repo may rewrite it. */
export const BASELINE_PATH: string = join(REPO_ROOT, 'docs/engineering/launch-compliance.json');

/** Directory holding one Markdown slice file per worker. */
export const SLICES_DIR: string = join(REPO_ROOT, 'docs/engineering/launch/slices');
