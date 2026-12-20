import type {
  AssignmentResult,
  CampaignVariant,
  HeadlineExperiment,
  HeroVariant,
} from './types.ts';

const AUTOMATED_AGENT_PATTERN =
  /bot|crawl|spider|slurp|lighthouse|headless|curl|wget|python|facebookexternalhit|twitterbot|slackbot|discordbot|whatsapp|preview|pingdom|uptimerobot/i;

/** Read a single cookie value by exact name from a Cookie header string. */
export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

/** Detect crawlers, headless audits, CLI fetchers, and browser prefetch requests. */
export function isAutomatedAgent(userAgent: string | null, headers: Headers): boolean {
  const purpose = headers.get('sec-purpose') ?? headers.get('purpose') ?? '';
  if (/prefetch|preview/i.test(purpose)) return true;
  if (!userAgent) return false;
  return AUTOMATED_AGENT_PATTERN.test(userAgent);
}

/** Look up a variant by ID within an experiment configuration. */
export function findVariant(
  experiment: HeadlineExperiment,
  id: string | null | undefined,
): HeroVariant | null {
  if (!id) return null;
  return experiment.variants.find((variant) => variant.id === id) ?? null;
}

/** Look up a campaign by ID within an experiment configuration, matching case-insensitively. */
export function findCampaign(
  experiment: HeadlineExperiment,
  id: string | null | undefined,
): CampaignVariant | null {
  if (!id) return null;
  const normalized = id.trim().toLowerCase();
  if (!normalized) return null;
  return experiment.campaigns?.find((campaign) => campaign.id.toLowerCase() === normalized) ?? null;
}

/** Sanitize a UTM value by trimming, lowercasing, and restricting it to safe characters. */
export function sanitizeUtmValue(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 64) return null;
  if (!/^[a-z0-9._-]+$/.test(normalized)) return null;
  return normalized;
}

/** Return the configured default (control) variant, falling back to the first entry. */
export function getDefaultVariant(experiment: HeadlineExperiment): HeroVariant {
  const found = findVariant(experiment, experiment.defaultVariantId) ?? experiment.variants.at(0);
  if (!found) throw new Error(`Experiment "${experiment.id}" defines no variants.`);
  return found;
}

/** Select a variant deterministically from a unit fraction `[0, 1)` using optional weights. */
export function pickVariant(variants: readonly HeroVariant[], randomFraction: number): HeroVariant {
  const first = variants.at(0);
  if (!first) throw new Error('Cannot select a variant from an empty list.');
  const totalWeight = variants.reduce((sum, variant) => sum + (variant.weight ?? 1), 0);
  const clamped = Math.min(Math.max(randomFraction, 0), 0.999999999);
  let cursor = clamped * totalWeight;
  for (const variant of variants) {
    cursor -= variant.weight ?? 1;
    if (cursor < 0) return variant;
  }
  return variants.at(-1) ?? first;
}

function cryptoRandomFraction(): number {
  const buffer = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buffer);
  return (buffer.at(0) ?? 0) / 0x1_0000_0000;
}

/** Resolve which headline variant to serve and whether to persist or log the assignment. */
export function resolveAssignment(
  experiment: HeadlineExperiment,
  request: Request,
  randomFraction?: number,
): AssignmentResult {
  const automated = isAutomatedAgent(request.headers.get('user-agent'), request.headers);
  const url = new URL(request.url);
  const campaign = experiment.campaignParam
    ? findCampaign(experiment, url.searchParams.get(experiment.campaignParam))
    : null;
  const utmSource = sanitizeUtmValue(url.searchParams.get('utm_source'));
  const existingCookie = parseCookie(request.headers.get('cookie'), experiment.cookieName);
  const utmVariant = findVariant(experiment, url.searchParams.get(experiment.queryParam));
  const cookieVariant = findVariant(experiment, existingCookie);
  const ogDescription = campaign?.description ?? null;

  if (utmVariant) {
    const needsCookie = existingCookie !== utmVariant.id;
    return {
      variant: utmVariant,
      source: 'utm',
      isNew: existingCookie === null,
      shouldLog: !automated,
      setCookie: !automated && needsCookie,
      campaign,
      utmSource,
      headlineLines: utmVariant.lines,
      pageTitle: utmVariant.title,
      ogDescription,
    };
  }

  if (campaign) {
    return {
      variant: cookieVariant ?? getDefaultVariant(experiment),
      source: 'campaign',
      isNew: existingCookie === null,
      shouldLog: !automated,
      setCookie: false,
      campaign,
      utmSource,
      headlineLines: campaign.lines,
      pageTitle: campaign.title,
      ogDescription,
    };
  }

  if (cookieVariant) {
    return {
      variant: cookieVariant,
      source: 'cookie',
      isNew: false,
      shouldLog: !automated,
      setCookie: false,
      campaign: null,
      utmSource,
      headlineLines: cookieVariant.lines,
      pageTitle: cookieVariant.title,
      ogDescription,
    };
  }

  const variant = pickVariant(experiment.variants, randomFraction ?? cryptoRandomFraction());
  return {
    variant,
    source: 'assigned',
    isNew: true,
    shouldLog: !automated,
    setCookie: !automated,
    campaign: null,
    utmSource,
    headlineLines: variant.lines,
    pageTitle: variant.title,
    ogDescription,
  };
}

/** Escape HTML special characters before injecting text into a rewritten template. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Render a two-line headline as safe HTML separated by a single line break. */
export function renderHeadlineHtml(lines: readonly [string, string]): string {
  return `${escapeHtml(lines[0])} <br /> ${escapeHtml(lines[1])}`;
}
