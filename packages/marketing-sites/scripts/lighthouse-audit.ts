import { existsSync } from 'node:fs';
import { createServer as createTcpServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import lighthouse, { type Result } from 'lighthouse';
import { startStaticServer } from './static-server.ts';

interface AuditTarget {
  site: 'docket' | 'athena';
  root: string;
  routes: readonly string[];
}

interface BudgetResult {
  target: string;
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo: number;
  lcpMs: number;
  cls: number;
  tbtMs: number;
}

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** One Studio budget. Scores must reach a `min`, and timings must stay within a `max`. */
interface Budget {
  readonly metric: Exclude<keyof BudgetResult, 'target'>;
  readonly label: string;
  readonly bound: 'min' | 'max';
  readonly limit: number;
  readonly unit: string;
}

const BUDGETS: readonly Budget[] = [
  { metric: 'performance', label: 'performance', bound: 'min', limit: 95, unit: '' },
  { metric: 'accessibility', label: 'accessibility', bound: 'min', limit: 100, unit: '' },
  { metric: 'bestPractices', label: 'best-practices', bound: 'min', limit: 100, unit: '' },
  { metric: 'seo', label: 'seo', bound: 'min', limit: 100, unit: '' },
  { metric: 'lcpMs', label: 'LCP', bound: 'max', limit: 2500, unit: 'ms' },
  { metric: 'cls', label: 'CLS', bound: 'max', limit: 0.1, unit: '' },
  { metric: 'tbtMs', label: 'TBT', bound: 'max', limit: 200, unit: 'ms' },
];

/** Prefer Cloudflare prebuilt assets so audits inspect the exact deployed directory. */
function resolveOutputRoot(appDir: string): string {
  const cfAssets = resolve(appDir, '.cloudflare/output/v0/workers/default/assets');
  if (existsSync(join(cfAssets, 'index.html'))) return cfAssets;
  return resolve(appDir, 'dist');
}

function categoryScore(lhr: Result, id: string): number {
  const category = lhr.categories[id] as { score?: number | null } | undefined;
  return typeof category?.score === 'number' ? Math.round(category.score * 100) : 0;
}

function metricValue(lhr: Result, id: string): number {
  const audit = lhr.audits[id] as { numericValue?: number } | undefined;
  return typeof audit?.numericValue === 'number' ? audit.numericValue : Number.POSITIVE_INFINITY;
}

const targets: readonly AuditTarget[] = [
  {
    site: 'docket',
    root: resolveOutputRoot(resolve(repoRoot, 'apps/docket-site')),
    routes: [
      '/',
      '/features/',
      '/solutions/',
      '/for/individuals/',
      '/pricing/',
      '/download/',
      '/developers/',
      '/changelog/',
    ],
  },
  {
    site: 'athena',
    root: resolveOutputRoot(resolve(repoRoot, 'apps/athena-site')),
    routes: ['/'],
  },
];

/** Reduce a Lighthouse report to the metrics that carry a budget. */
function summarize(target: string, lhr: Result): BudgetResult {
  return {
    target,
    performance: categoryScore(lhr, 'performance'),
    accessibility: categoryScore(lhr, 'accessibility'),
    bestPractices: categoryScore(lhr, 'best-practices'),
    seo: categoryScore(lhr, 'seo'),
    lcpMs: Math.round(metricValue(lhr, 'largest-contentful-paint')),
    cls: Number(metricValue(lhr, 'cumulative-layout-shift').toFixed(4)),
    tbtMs: Math.round(metricValue(lhr, 'total-blocking-time')),
  };
}

/** List every budget that a route misses. */
function budgetFailures(summary: BudgetResult): string[] {
  return BUDGETS.flatMap(({ metric, label, bound, limit, unit }) => {
    const value = summary[metric];
    const missed = bound === 'min' ? value < limit : value > limit;
    if (!missed) return [];
    return [
      `${summary.target} ${label} ${value}${unit} ${bound === 'min' ? '<' : '>'} ${limit}${unit}`,
    ];
  });
}

/** Audit every route of one built site. */
async function auditSite(target: AuditTarget, port: number): Promise<BudgetResult[]> {
  const server = await startStaticServer(target.root);
  const summaries: BudgetResult[] = [];
  try {
    for (const route of target.routes) {
      const run = await lighthouse(`${server.url}${route}`, {
        port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
        formFactor: 'desktop',
        screenEmulation: { disabled: true },
        throttlingMethod: 'provided',
      });
      if (!run?.lhr) throw new Error(`Lighthouse returned no result for ${target.site}${route}`);
      const summary = summarize(`${target.site}:${route}`, run.lhr);
      summaries.push(summary);
      console.log(
        `${summary.target} perf=${summary.performance} a11y=${summary.accessibility} bp=${summary.bestPractices} seo=${summary.seo} lcp=${summary.lcpMs}ms cls=${summary.cls} tbt=${summary.tbtMs}ms`,
      );
    }
  } finally {
    await server.close();
  }
  return summaries;
}

/** Allocate an ephemeral loopback port for Chromium's remote debugging endpoint. */
function allocateDebugPort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createTcpServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => {
          reject(new Error('Expected ephemeral TCP port'));
        });
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolvePromise(port);
      });
    });
  });
}

const debugPort = await allocateDebugPort();
const browser = await chromium.launch({
  args: [
    `--remote-debugging-port=${debugPort}`,
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ],
});

const results: BudgetResult[] = [];
try {
  for (const target of targets) results.push(...(await auditSite(target, debugPort)));
} finally {
  await browser.close();
}

const failures = results.flatMap(budgetFailures);
if (failures.length > 0) {
  console.error('\nLighthouse budget failures:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} Lighthouse routes passed Studio budgets.`);
