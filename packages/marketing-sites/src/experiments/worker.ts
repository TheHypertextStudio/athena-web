import { findVariant, isAutomatedAgent, renderHeadlineHtml, resolveAssignment } from './assign.ts';
import type { ExperimentEventKind, HeadlineExperiment } from './types.ts';

/** Narrow interface matching the Cloudflare Workers static assets binding. */
export interface WorkerAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/** Single data point sent to Cloudflare Workers Analytics Engine. */
export interface AnalyticsEngineDataPoint {
  readonly indexes?: string[];
  readonly blobs?: string[];
  readonly doubles?: number[];
}

/** Narrow interface matching the Cloudflare Workers Analytics Engine binding. */
export interface AnalyticsEngineDataset {
  writeDataPoint(dataPoint: AnalyticsEngineDataPoint): void | Promise<void>;
}

/** Narrow interface matching Cloudflare Workers execution context. */
export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** Environment bindings expected by the marketing experiment Worker. */
export interface WorkerEnv {
  readonly ASSETS: WorkerAssetsBinding;
  readonly EXP_ANALYTICS?: AnalyticsEngineDataset;
}

/** Subset of the Cloudflare HTMLRewriter element interface used for headline swaps. */
export interface HtmlRewriterElement {
  setAttribute(name: string, value: string): HtmlRewriterElement;
  setInnerContent(content: string, options?: { readonly html?: boolean }): HtmlRewriterElement;
}

/** Element handler callback for HTMLRewriter. */
export interface HtmlRewriterHandler {
  element(element: HtmlRewriterElement): void;
}

/** Minimal HTMLRewriter instance interface. */
export interface HtmlRewriterInstance {
  on(selector: string, handler: HtmlRewriterHandler): HtmlRewriterInstance;
  transform(response: Response): Response;
}

/** Constructor interface for Cloudflare HTMLRewriter (injectable in unit tests). */
export type HtmlRewriterConstructor = new () => HtmlRewriterInstance;

/** Options for creating the shared marketing experiment Worker. */
export interface MarketingExperimentWorkerConfig {
  readonly experiments: readonly HeadlineExperiment[];
  readonly htmlRewriter?: HtmlRewriterConstructor;
}

/** Minimal Cloudflare Worker fetch handler export shape. */
export interface MarketingExperimentWorker {
  fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<Response>;
}

const BEACON_PATH = '/api/exp';
const MAX_BEACON_BYTES = 1024;
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const VALID_EVENTS = new Set<ExperimentEventKind>(['cta_click', 'nav_intent']);

function getCountry(request: Request): string {
  const cf = (request as Request & { cf?: { country?: string } }).cf;
  return typeof cf?.country === 'string' && cf.country.length > 0 ? cf.country : 'unknown';
}

function sanitizeTarget(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.length > 64) return null;
  if (!/^[a-z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

function sanitizePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128 || !trimmed.startsWith('/')) return null;
  return trimmed;
}

function writePoint(
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  dataPoint: AnalyticsEngineDataPoint,
): void {
  if (!env.EXP_ANALYTICS) return;
  ctx.waitUntil(Promise.resolve(env.EXP_ANALYTICS.writeDataPoint(dataPoint)));
}

function isExperimentEventKind(value: unknown): value is ExperimentEventKind {
  return typeof value === 'string' && VALID_EVENTS.has(value as ExperimentEventKind);
}

function isCrossOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin !== url.origin;
}

async function handleBeacon(
  request: Request,
  url: URL,
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  experimentsById: ReadonlyMap<string, HeadlineExperiment>,
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  if (isCrossOrigin(request, url)) {
    return new Response(null, { status: 403 });
  }
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BEACON_BYTES) {
    return new Response(null, { status: 400 });
  }
  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (bodyText.length === 0 || bodyText.length > MAX_BEACON_BYTES) {
    return new Response(null, { status: 400 });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return new Response(null, { status: 400 });
  }
  const record = parsed as Record<string, unknown>;
  const experiment =
    typeof record['experiment'] === 'string' ? experimentsById.get(record['experiment']) : null;
  if (!experiment) return new Response(null, { status: 400 });
  const variant = findVariant(
    experiment,
    typeof record['variant'] === 'string' ? record['variant'] : null,
  );
  if (!variant) return new Response(null, { status: 400 });
  if (!isExperimentEventKind(record['event'])) return new Response(null, { status: 400 });
  const target = sanitizeTarget(record['target']);
  const path = sanitizePath(record['path']);
  if (!target || !path) return new Response(null, { status: 400 });

  if (!isAutomatedAgent(request.headers.get('user-agent'), request.headers)) {
    writePoint(env, ctx, {
      indexes: [experiment.id],
      blobs: [experiment.id, variant.id, record['event'], target, path, getCountry(request)],
      doubles: [1, 0],
    });
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

function resolveRewriter(config: MarketingExperimentWorkerConfig): HtmlRewriterConstructor | null {
  if (config.htmlRewriter) return config.htmlRewriter;
  const globalRewriter = (globalThis as { HTMLRewriter?: HtmlRewriterConstructor }).HTMLRewriter;
  return typeof globalRewriter === 'function' ? globalRewriter : null;
}

async function handleHomepage(
  request: Request,
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  experiment: HeadlineExperiment,
  config: MarketingExperimentWorkerConfig,
): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || !contentType.includes('text/html')) return response;

  const assignment = resolveAssignment(experiment, request);
  const Rewriter = resolveRewriter(config);
  const transformed = Rewriter
    ? new Rewriter()
        .on('html', {
          element(el) {
            el.setAttribute('data-exp-variant', assignment.variant.id);
            el.setAttribute('data-exp-source', assignment.source);
          },
        })
        .on(`#${experiment.targetId}`, {
          element(el) {
            el.setInnerContent(renderHeadlineHtml(assignment.variant.lines), { html: true });
          },
        })
        .on('title', {
          element(el) {
            el.setInnerContent(assignment.variant.title);
          },
        })
        .transform(response)
    : response;

  const headers = new Headers(transformed.headers);
  headers.append('Vary', 'Cookie');
  headers.set(
    'X-Docket-Experiment',
    `${experiment.id}:${assignment.variant.id}:${assignment.source}`,
  );
  if (assignment.source !== 'bot') {
    headers.set('Cache-Control', 'private, no-store');
  }
  if (assignment.setCookie) {
    headers.append(
      'Set-Cookie',
      `${experiment.cookieName}=${encodeURIComponent(assignment.variant.id)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax; Secure`,
    );
  }

  if (assignment.shouldLog) {
    writePoint(env, ctx, {
      indexes: [experiment.id],
      blobs: [experiment.id, assignment.variant.id, 'impression', 'home', '/', getCountry(request)],
      doubles: [1, assignment.isNew ? 1 : 0],
    });
  }

  return new Response(transformed.body, {
    status: transformed.status,
    statusText: transformed.statusText,
    headers,
  });
}

/** Create a Cloudflare Worker handler that rewrites headline variants and logs Analytics Engine events. */
export function createMarketingExperimentWorker(
  config: MarketingExperimentWorkerConfig,
): MarketingExperimentWorker {
  const experimentsById = new Map(config.experiments.map((exp) => [exp.id, exp]));
  const primaryExperiment = config.experiments.at(0);

  return {
    async fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === BEACON_PATH) {
        return handleBeacon(request, url, env, ctx, experimentsById);
      }
      if (
        primaryExperiment &&
        request.method === 'GET' &&
        (url.pathname === '/' || url.pathname === '/index.html')
      ) {
        return handleHomepage(request, env, ctx, primaryExperiment, config);
      }
      return env.ASSETS.fetch(request);
    },
  };
}
