import type { AssignmentResult, HeadlineExperiment, HeroVariant } from './types.ts';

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

/** Resolve a `?variant=<id>` or `?variant=<experiment>:<id>` preview parameter. */
export function resolveQueryVariant(
  experiment: HeadlineExperiment,
  rawValue: string | null,
): HeroVariant | null {
  if (!rawValue) return null;
  const separator = rawValue.indexOf(':');
  if (separator === -1) return findVariant(experiment, rawValue);
  const experimentId = rawValue.slice(0, separator);
  if (experimentId !== experiment.id) return null;
  return findVariant(experiment, rawValue.slice(separator + 1));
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
  const url = new URL(request.url);
  const queryVariant = resolveQueryVariant(experiment, url.searchParams.get(experiment.queryParam));
  if (queryVariant) {
    return {
      variant: queryVariant,
      source: 'query',
      isNew: false,
      shouldLog: false,
      setCookie: false,
    };
  }

  if (isAutomatedAgent(request.headers.get('user-agent'), request.headers)) {
    return {
      variant: getDefaultVariant(experiment),
      source: 'bot',
      isNew: false,
      shouldLog: false,
      setCookie: false,
    };
  }

  const cookieVariant = findVariant(
    experiment,
    parseCookie(request.headers.get('cookie'), experiment.cookieName),
  );
  if (cookieVariant) {
    return {
      variant: cookieVariant,
      source: 'cookie',
      isNew: false,
      shouldLog: true,
      setCookie: false,
    };
  }

  const fraction = randomFraction ?? cryptoRandomFraction();
  return {
    variant: pickVariant(experiment.variants, fraction),
    source: 'assigned',
    isNew: true,
    shouldLog: true,
    setCookie: true,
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
