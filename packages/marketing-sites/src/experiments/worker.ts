import {
  findCampaign,
  findVariant,
  isAutomatedAgent,
  renderHeadlineHtml,
  resolveAssignment,
  sanitizeUtmValue,
} from './assign.ts';
import type { AssignmentResult, ExperimentEventKind, HeadlineExperiment } from './types.ts';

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

/** Options passed to {@link HtmlRewriterElement.setInnerContent}. */
export interface HtmlRewriterSetContentOptions {
  readonly html?: boolean;
}

/** Subset of the Cloudflare HTMLRewriter element interface used for headline swaps. */
export interface HtmlRewriterElement {
  setAttribute(name: string, value: string): HtmlRewriterElement;
  setInnerContent(content: string, options?: HtmlRewriterSetContentOptions): HtmlRewriterElement;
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

interface OptionalSanitizedField {
  readonly ok: boolean;
  readonly value: string | null;
}

/** Resolve a beacon variant to a real variant ID or a `campaign-<id>` reported ID. */
function resolveBeaconVariantId(experiment: HeadlineExperiment, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.startsWith('campaign-')) {
    const campaign = findCampaign(experiment, raw.slice('campaign-'.length));
    return campaign ? `campaign-${campaign.id}` : null;
  }
  return findVariant(experiment, raw)?.id ?? null;
}

/** Read an optional sanitized beacon field, flagging present-but-invalid values. */
function readOptionalSanitizedField(
  record: Record<string, unknown>,
  key: 'campaign' | 'utmSource',
): OptionalSanitizedField {
  if (!(key in record) || record[key] === undefined) return { ok: true, value: null };
  const raw = record[key];
  if (typeof raw !== 'string') return { ok: false, value: null };
  const sanitized = sanitizeUtmValue(raw);
  if (sanitized !== null) return { ok: true, value: sanitized };
  if (raw.trim() === '') return { ok: true, value: null };
  return { ok: false, value: null };
}

/** A beacon whose every field passed validation. */
interface Beacon {
  readonly experimentId: string;
  readonly variantId: string;
  readonly event: ExperimentEventKind;
  readonly target: string;
  readonly path: string;
  readonly campaign: string;
  readonly utmSource: string;
}

/** Read a beacon body as a JSON object, or `null` when it is too large or malformed. */
async function readBeaconRecord(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BEACON_BYTES) return null;
  try {
    const bodyText = await request.text();
    if (bodyText.length === 0 || bodyText.length > MAX_BEACON_BYTES) return null;
    const parsed: unknown = JSON.parse(bodyText);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Validate a beacon against the known experiments, or return `null` when any field is invalid. */
function parseBeacon(
  record: Record<string, unknown>,
  experimentsById: ReadonlyMap<string, HeadlineExperiment>,
): Beacon | null {
  const experiment =
    typeof record['experiment'] === 'string' ? experimentsById.get(record['experiment']) : null;
  if (!experiment) return null;
  const variantId = resolveBeaconVariantId(experiment, record['variant']);
  const event = record['event'];
  if (!variantId || !isExperimentEventKind(event)) return null;
  const campaign = readOptionalSanitizedField(record, 'campaign');
  const utmSource = readOptionalSanitizedField(record, 'utmSource');
  if (!campaign.ok || !utmSource.ok) return null;
  const target = sanitizeTarget(record['target']);
  const path = sanitizePath(record['path']);
  if (!target || !path) return null;
  return {
    experimentId: experiment.id,
    variantId,
    event,
    target,
    path,
    campaign: campaign.value ?? '',
    utmSource: utmSource.value ?? '',
  };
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
  const record = await readBeaconRecord(request);
  const beacon = record && parseBeacon(record, experimentsById);
  if (!beacon) return new Response(null, { status: 400 });

  if (!isAutomatedAgent(request.headers.get('user-agent'), request.headers)) {
    writePoint(env, ctx, {
      indexes: [beacon.experimentId],
      blobs: [
        beacon.experimentId,
        beacon.variantId,
        beacon.event,
        beacon.target,
        beacon.path,
        getCountry(request),
        beacon.campaign,
        beacon.utmSource,
      ],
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

/** Put the assigned headline, and any campaign copy, into the homepage HTML. */
function rewriteHomepage(
  Rewriter: HtmlRewriterConstructor,
  response: Response,
  experiment: HeadlineExperiment,
  assignment: AssignmentResult,
  reportedVariantId: string,
): Response {
  const rewriter = new Rewriter()
    .on('html', {
      element(el) {
        el.setAttribute('data-exp-variant', reportedVariantId);
        el.setAttribute('data-exp-source', assignment.source);
        if (assignment.campaign) {
          el.setAttribute('data-exp-campaign', assignment.campaign.id);
        }
        if (assignment.utmSource) {
          el.setAttribute('data-exp-utm-source', assignment.utmSource);
        }
      },
    })
    .on(`#${experiment.targetId}`, {
      element(el) {
        el.setInnerContent(renderHeadlineHtml(assignment.headlineLines), { html: true });
      },
    })
    .on('title', {
      element(el) {
        el.setInnerContent(assignment.pageTitle);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', assignment.pageTitle);
      },
    });
  const { campaign } = assignment;
  if (campaign) {
    rewriter
      .on('#hero-lead', {
        element(el) {
          el.setInnerContent(campaign.lead);
        },
      })
      .on('#hero-secondary-cta', {
        element(el) {
          el.setAttribute('href', campaign.secondaryCtaHref);
          el.setAttribute('data-exp-cta', `hero-campaign-${campaign.id}`);
          el.setInnerContent(campaign.secondaryCtaLabel);
        },
      })
      .on('meta[property="og:description"]', {
        element(el) {
          el.setAttribute('content', campaign.description);
        },
      });
  }
  return rewriter.transform(response);
}

/** Describe one homepage view of the assigned headline. */
function impressionPoint(
  experimentId: string,
  assignment: AssignmentResult,
  reportedVariantId: string,
  country: string,
): AnalyticsEngineDataPoint {
  return {
    indexes: [experimentId],
    blobs: [
      experimentId,
      reportedVariantId,
      'impression',
      'home',
      '/',
      country,
      assignment.campaign?.id ?? '',
      assignment.utmSource ?? '',
    ],
    doubles: [1, assignment.isNew ? 1 : 0],
  };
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
  const reportedVariantId =
    assignment.source === 'campaign' && assignment.campaign
      ? `campaign-${assignment.campaign.id}`
      : assignment.variant.id;
  const Rewriter = resolveRewriter(config);
  const transformed = Rewriter
    ? rewriteHomepage(Rewriter, response, experiment, assignment, reportedVariantId)
    : response;

  const headers = new Headers(transformed.headers);
  headers.append('Vary', 'Cookie');
  headers.set('X-Docket-Experiment', `${experiment.id}:${reportedVariantId}:${assignment.source}`);
  headers.set('Cache-Control', 'private, no-store');
  if (assignment.setCookie) {
    headers.append(
      'Set-Cookie',
      `${experiment.cookieName}=${encodeURIComponent(assignment.variant.id)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax; Secure`,
    );
  }

  if (assignment.shouldLog) {
    const country = getCountry(request);
    writePoint(env, ctx, impressionPoint(experiment.id, assignment, reportedVariantId, country));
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
