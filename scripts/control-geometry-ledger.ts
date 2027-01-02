/**
 * Regenerate or check `tooling/eslint-config/control-geometry-debt.json`.
 *
 * @remarks
 * `docket-ui/no-control-geometry-override` refuses size, padding, corner and type classes on a
 * shared control. Turning it on with no exceptions fails every file that already restyles one, so
 * this records each existing override by identity (`Button:h-7`) and the rule spares exactly
 * those. A new override, or a different one in the same file, still fails.
 *
 * A ratchet, not a target. Remove an override, run `pnpm control-geometry:ledger`, commit the
 * smaller file. `--check` fails when the committed record differs from a fresh measurement in
 * either direction: a missing entry is a new override, and a surplus entry is an exemption that
 * outlived its override or its file. ESLint reports both for files it lints; this is what catches
 * an entry for a file that no longer exists.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';

import { controlGeometryConfig } from '../tooling/eslint-config/index.js';

const ROOT = resolve(import.meta.dirname, '..');
const LEDGER = resolve(ROOT, 'tooling/eslint-config/control-geometry-debt.json');
const RULE = 'docket-ui/no-control-geometry-override';

/** The rule states the override in its message; `LintMessage` does not expose the data directly. */
const REPORTED = /^`(.+)` overrides .* of the shared (\w+)\./;

const CHECK = process.argv.includes('--check');

// `cwd` is load-bearing: Linter relativizes each path against it before matching `files`.
const linter = new Linter({ configType: 'flat', cwd: ROOT });
// The preset's own block with an empty record, so every existing override is reported and the
// file patterns are stated once. Only the parser is added; the rule needs no type information.
const config: Linter.Config[] = (controlGeometryConfig as unknown as Linter.Config[]).map(
  (block) => ({
    ...block,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
    },
    rules: { [RULE]: ['error', { debt: {} }] },
  }),
);

const files = execFileSync('git', ['ls-files', '*.ts', '*.tsx'], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 1 << 28,
})
  .split('\n')
  // existsSync: the index can list a file that is deleted on disk but not yet staged as such.
  .filter((file) => file !== '' && existsSync(resolve(ROOT, file)))
  .sort();

const measured: Record<string, string[]> = {};
let total = 0;
for (const file of files) {
  const source = readFileSync(resolve(ROOT, file), 'utf8');
  const identities: string[] = [];
  for (const message of linter.verify(source, config, file)) {
    if (message.ruleId !== RULE) continue;
    const found = REPORTED.exec(message.message);
    if (!found?.[1] || !found[2])
      throw new Error(`${RULE} reworded its message: ${message.message}`);
    identities.push(`${found[2]}:${found[1]}`);
  }
  if (identities.length === 0) continue;
  // Sorted, so a regeneration diffs as the overrides that changed and nothing else.
  measured[file] = identities.sort();
  total += identities.length;
}

if (!CHECK) {
  writeFileSync(LEDGER, `${JSON.stringify(measured, null, 2)}\n`);
  process.stdout.write(
    `control geometry ledger: ${String(Object.keys(measured).length)} files, ${String(total)} overrides\n`,
  );
  process.exit(0);
}

const committed = JSON.parse(readFileSync(LEDGER, 'utf8')) as Record<string, string[]>;
const problems: string[] = [];
for (const file of new Set([...Object.keys(measured), ...Object.keys(committed)])) {
  const surplus = [...(committed[file] ?? [])];
  for (const identity of measured[file] ?? []) {
    const index = surplus.indexOf(identity);
    if (index === -1) problems.push(`${file}: ${identity} is a new override`);
    else surplus.splice(index, 1);
  }
  for (const identity of surplus) {
    problems.push(`${file}: ${identity} is recorded and no longer present`);
  }
}

if (problems.length > 0) {
  process.stderr.write(
    `control geometry ledger: ${String(problems.length)} difference(s). The record may only shrink.\n` +
      `${problems.map((line) => `  - ${line}`).join('\n')}\n` +
      'Remove a new override. For one that is gone, run `pnpm control-geometry:ledger`.\n',
  );
  process.exit(1);
}

process.stdout.write(
  `control geometry ledger: clean (${String(Object.keys(measured).length)} files, ${String(total)} overrides)\n`,
);
