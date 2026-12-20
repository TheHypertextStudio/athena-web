import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import lighthouse, { type Result } from 'lighthouse';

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
const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const THRESHOLDS = {
  performance: 95,
  accessibility: 100,
  bestPractices: 100,
  seo: 100,
  lcpMs: 2500,
  cls: 0.1,
  tbtMs: 200,
};

/** Prefer Cloudflare prebuilt assets so audits inspect the exact deployed directory. */
function resolveOutputRoot(appDir: string): string {
  const cfAssets = resolve(appDir, '.cloudflare/output/v0/workers/default/assets');
  if (existsSync(join(cfAssets, 'index.html'))) return cfAssets;
  return resolve(appDir, 'dist');
}

/** Extract CSP header string from `_headers` when present so Lighthouse runs under real policy. */
function readCspHeader(root: string): string | undefined {
  const headersPath = join(root, '_headers');
  if (!existsSync(headersPath)) return undefined;
  const content = readFileSync(headersPath, 'utf8');
  return /Content-Security-Policy:\s*([^\n\r]+)/i.exec(content)?.[1]?.trim();
}

/** Serve a static Astro directory with directory index handling and real CSP headers. */
function startStaticServer(root: string): Promise<{ url: string; close: () => Promise<void> }> {
  const csp = readCspHeader(root);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    if (pathname.includes('..')) {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    let filePath = join(root, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = join(filePath, 'index.html');
    }
    if (!existsSync(filePath) && existsSync(`${filePath}/index.html`)) {
      filePath = `${filePath}/index.html`;
    }
    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      const fallback = join(root, '404.html');
      if (existsSync(fallback)) createReadStream(fallback).pipe(res);
      else res.end('Not found');
      return;
    }
    const headers: Record<string, string> = {
      'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
    };
    if (csp && filePath.endsWith('.html')) headers['Content-Security-Policy'] = csp;
    res.writeHead(200, headers);
    createReadStream(filePath).pipe(res);
  });

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Expected ephemeral TCP port'));
        return;
      }
      resolvePromise({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            server.close((error) => {
              if (error) closeReject(error);
              else closeResolve();
            });
          }),
      });
    });
  });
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

const results: BudgetResult[] = [];
const failures: string[] = [];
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

try {
  for (const target of targets) {
    const server = await startStaticServer(target.root);
    try {
      for (const route of target.routes) {
        const url = `${server.url}${route}`;
        const run = await lighthouse(url, {
          port: debugPort,
          output: 'json',
          logLevel: 'error',
          onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
          formFactor: 'desktop',
          screenEmulation: { disabled: true },
          throttlingMethod: 'provided',
        });
        if (!run?.lhr) throw new Error(`Lighthouse returned no result for ${target.site}${route}`);
        const summary: BudgetResult = {
          target: `${target.site}:${route}`,
          performance: categoryScore(run.lhr, 'performance'),
          accessibility: categoryScore(run.lhr, 'accessibility'),
          bestPractices: categoryScore(run.lhr, 'best-practices'),
          seo: categoryScore(run.lhr, 'seo'),
          lcpMs: Math.round(metricValue(run.lhr, 'largest-contentful-paint')),
          cls: Number(metricValue(run.lhr, 'cumulative-layout-shift').toFixed(4)),
          tbtMs: Math.round(metricValue(run.lhr, 'total-blocking-time')),
        };
        results.push(summary);
        console.log(
          `${summary.target} perf=${summary.performance} a11y=${summary.accessibility} bp=${summary.bestPractices} seo=${summary.seo} lcp=${summary.lcpMs}ms cls=${summary.cls} tbt=${summary.tbtMs}ms`,
        );
        if (summary.performance < THRESHOLDS.performance)
          failures.push(
            `${summary.target} performance ${summary.performance} < ${THRESHOLDS.performance}`,
          );
        if (summary.accessibility < THRESHOLDS.accessibility)
          failures.push(
            `${summary.target} accessibility ${summary.accessibility} < ${THRESHOLDS.accessibility}`,
          );
        if (summary.bestPractices < THRESHOLDS.bestPractices)
          failures.push(
            `${summary.target} best-practices ${summary.bestPractices} < ${THRESHOLDS.bestPractices}`,
          );
        if (summary.seo < THRESHOLDS.seo)
          failures.push(`${summary.target} seo ${summary.seo} < ${THRESHOLDS.seo}`);
        if (summary.lcpMs > THRESHOLDS.lcpMs)
          failures.push(`${summary.target} LCP ${summary.lcpMs}ms > ${THRESHOLDS.lcpMs}ms`);
        if (summary.cls > THRESHOLDS.cls)
          failures.push(`${summary.target} CLS ${summary.cls} > ${THRESHOLDS.cls}`);
        if (summary.tbtMs > THRESHOLDS.tbtMs)
          failures.push(`${summary.target} TBT ${summary.tbtMs}ms > ${THRESHOLDS.tbtMs}ms`);
      }
    } finally {
      await server.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error('\nLighthouse budget failures:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} Lighthouse routes passed Studio budgets.`);
