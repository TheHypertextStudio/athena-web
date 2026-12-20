import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const styleDirs = [
  resolve(repoRoot, 'apps/docket-site/src/styles'),
  resolve(repoRoot, 'apps/athena-site/src/styles'),
];

const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|color-mix)\(/;
const RAW_DURATION =
  /(?:transition(?:-duration)?|animation(?:-duration|-delay)?)\s*:[^;]*\b\d*\.?\d+(?:ms|s)\b/;
const RAW_Z_INDEX = /\bz-index\s*:\s*-?\d+\b/;
const DEAD_DARK_ATTR = /\[data-theme=['"]dark['"]\]/;

/** Strip CSS comments so prose mentions do not trigger token policy rules. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Collect all CSS files inside the given directories. */
function listCssFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.css'))
    .sort()
    .map((entry) => join(dir, entry));
}

await test('product stylesheets use shared theme, motion, and layering tokens exclusively', () => {
  const violations: string[] = [];
  for (const dir of styleDirs) {
    for (const file of listCssFiles(dir)) {
      const stripped = stripComments(readFileSync(file, 'utf8'));
      const lines = stripped.split(/\r?\n/);
      lines.forEach((line, index) => {
        const ref = `${file.slice(repoRoot.length)}:${index + 1}`;
        if (RAW_COLOR.test(line)) violations.push(`raw color at ${ref}: ${line.trim()}`);
        if (RAW_DURATION.test(line)) violations.push(`raw duration at ${ref}: ${line.trim()}`);
        if (RAW_Z_INDEX.test(line)) violations.push(`raw z-index at ${ref}: ${line.trim()}`);
        if (DEAD_DARK_ATTR.test(line))
          violations.push(`dead data-theme="dark" selector at ${ref}: ${line.trim()}`);
      });
    }
  }
  assert.deepEqual(violations, []);
});

await test('shared marketing tokens stay free of unused dark-theme attribute selectors', () => {
  const sharedDir = resolve(repoRoot, 'packages/marketing-sites/src/styles');
  const violations: string[] = [];
  for (const file of listCssFiles(sharedDir)) {
    const stripped = stripComments(readFileSync(file, 'utf8'));
    stripped.split(/\r?\n/).forEach((line, index) => {
      if (DEAD_DARK_ATTR.test(line)) {
        violations.push(`${file.slice(repoRoot.length)}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(violations, []);
});
