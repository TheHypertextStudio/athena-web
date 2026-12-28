import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORKSPACE_ROOT } from '../workspace';

/** Customer-facing surfaces where even adjectival "the Hypertext Studio ..." is forbidden. */
const PUBLIC_COPY_PREFIXES = [
  'apps/docket-site/src/',
  'apps/athena-site/src/',
  'apps/web/src/app/',
  'apps/docs/',
] as const;

/** Self-references and binary/lockfile paths excluded from text scanning. */
const SKIP_PATHS = new Set([
  'packages/test-utils/tests/workspace-policies/brand-name-policy.test.ts',
  'apps/web/tests/copy/public-copy-gate.test.ts',
  'apps/docket-site/tests/site.test.ts',
  'apps/athena-site/tests/site.test.ts',
  'docs/design/copy-rubric.md',
  'pnpm-lock.yaml',
]);

/** Internal-only adjectival modifiers permitted after "the Hypertext Studio ". */
const ALLOWED_ADJECTIVAL_MODIFIERS = new RegExp(
  String.raw`^\s+(?:account|browser|Chrome|GCP|manifest|Mapbox|operating context|plugin|provider|release collateral|site|Stripe|test sandbox|website)\b`,
  'i',
);

const LEADING_ARTICLE_PATTERN = /\bthe\s+hypertext\s+studio\b/gi;

const BINARY_EXTENSION = /\.(?:avif|eot|gif|ico|jpe?g|otf|pdf|png|ttf|webp|woff2?|zip)$/i;

interface BrandNameViolation {
  readonly file: string;
  readonly line: number;
  readonly snippet: string;
  readonly reason: string;
}

function isPublicCopyPath(relativePath: string): boolean {
  return PUBLIC_COPY_PREFIXES.some((prefix) => relativePath.startsWith(prefix));
}

function findBrandNameViolations(
  relativePath: string,
  content: string,
): readonly BrandNameViolation[] {
  const isPublic = isPublicCopyPath(relativePath);
  const violations: BrandNameViolation[] = [];
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    LEADING_ARTICLE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LEADING_ARTICLE_PATTERN.exec(line)) !== null) {
      const nextLine = lines[index + 1] ?? '';
      const trailing = `${line.slice(match.index + match[0].length)} ${nextLine}`;
      if (isPublic) {
        violations.push({
          file: relativePath,
          line: index + 1,
          snippet: line.trim(),
          reason: 'customer-facing copy must not use "the Hypertext Studio"',
        });
        continue;
      }
      if (!ALLOWED_ADJECTIVAL_MODIFIERS.test(trailing)) {
        violations.push({
          file: relativePath,
          line: index + 1,
          snippet: line.trim(),
          reason: 'write "Hypertext Studio" or "Hypertext Studio, LLC" without a leading "the"',
        });
      }
    }
  }
  return violations;
}

function trackedTextFiles(): readonly string[] {
  const output = execFileSync('git', ['ls-files'], { cwd: WORKSPACE_ROOT, encoding: 'utf8' });
  return output
    .split('\n')
    .filter((file) => file.length > 0 && !SKIP_PATHS.has(file) && !BINARY_EXTENSION.test(file));
}

describe('Hypertext Studio brand name policy', () => {
  it('rejects noun uses of "the Hypertext Studio"', () => {
    expect(
      findBrandNameViolations('docs/example.md', 'Docket is operated by The Hypertext Studio.'),
    ).toHaveLength(1);
    expect(
      findBrandNameViolations(
        'docs/example.md',
        'These terms are between you and the Hypertext Studio for use of Docket.',
      ),
    ).toHaveLength(1);
    expect(
      findBrandNameViolations('docs/example.md', 'The Hypertext Studio is not liable.'),
    ).toHaveLength(1);
  });

  it('permits rare internal adjectival uses outside customer-facing surfaces', () => {
    expect(
      findBrandNameViolations(
        'docs/engineering/stripe-billing-runbook.md',
        'Operate Docket billing only in the Hypertext Studio Stripe account.',
      ),
    ).toEqual([]);
    expect(
      findBrandNameViolations(
        'scripts/integration-providers.ts',
        'Open Dashboard in the Hypertext Studio Chrome profile.',
      ),
    ).toEqual([]);
  });

  it('rejects even adjectival uses on customer-facing surfaces', () => {
    expect(
      findBrandNameViolations(
        'apps/docket-site/src/pages/about.astro',
        'Built with the Hypertext Studio plugin.',
      ),
    ).toHaveLength(1);
    expect(
      findBrandNameViolations(
        'apps/docs/guides/what-docket-is.mdx',
        'See the Hypertext Studio website.',
      ),
    ).toHaveLength(1);
  });

  it('contains no disallowed "the Hypertext Studio" uses across tracked files', () => {
    const violations = trackedTextFiles().flatMap((relativePath) => {
      const content = readFileSync(resolve(WORKSPACE_ROOT, relativePath), 'utf8');
      if (!/hypertext\s+studio/i.test(content)) return [];
      return findBrandNameViolations(relativePath, content);
    });

    expect(
      violations,
      violations.map((v) => `${v.file}:${v.line}: ${v.reason}\n  ${v.snippet}`).join('\n'),
    ).toEqual([]);
  });
});
