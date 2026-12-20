import { parseCookie, sanitizeUtmValue } from './assign.ts';
import type { ExperimentBeaconPayload, ExperimentEventKind } from './types.ts';

/** Minimal client configuration for sending experiment CTA and intent beacons. */
export interface ExperimentClientConfig {
  readonly id: string;
  readonly cookieName: string;
}

const BEACON_ENDPOINT = '/api/exp';
const INTENT_TARGETS: Readonly<Record<string, string>> = {
  '/pricing/': 'pricing-page',
  '/download/': 'download-page',
};

function sendBeacon(payload: ExperimentBeaconPayload): void {
  if (typeof navigator.sendBeacon !== 'function') return;
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  navigator.sendBeacon(BEACON_ENDPOINT, blob);
}

function readStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable; in-memory attribution for this page still applies.
  }
}

/** Attach delegated CTA click and intent-page beacons using edge-assigned dataset and cookie state. */
export function initializeHeadlineExperiment(config: ExperimentClientConfig): void {
  const root = document.documentElement;
  const campaignKey = `exp:${config.id}:campaign`;
  const utmSourceKey = `exp:${config.id}:utm_source`;

  const pageCampaign = sanitizeUtmValue(root.dataset['expCampaign'] ?? null);
  const pageUtmSource = sanitizeUtmValue(root.dataset['expUtmSource'] ?? null);
  if (pageCampaign) writeStorage(campaignKey, pageCampaign);
  if (pageUtmSource) writeStorage(utmSourceKey, pageUtmSource);

  const activeCampaign = pageCampaign ?? sanitizeUtmValue(readStorage(campaignKey));
  const activeUtmSource = pageUtmSource ?? sanitizeUtmValue(readStorage(utmSourceKey));
  const activeVariant =
    root.dataset['expVariant'] ?? parseCookie(document.cookie, config.cookieName);
  if (!activeVariant) return;

  const emit = (event: ExperimentEventKind, target: string): void => {
    sendBeacon({
      experiment: config.id,
      variant: activeVariant,
      event,
      target,
      path: window.location.pathname,
      ...(activeCampaign ? { campaign: activeCampaign } : {}),
      ...(activeUtmSource ? { utmSource: activeUtmSource } : {}),
    });
  };

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof window.Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[data-exp-cta]');
    const target = link?.dataset['expCta'];
    if (target) emit('cta_click', target);
  });

  const intentTarget = INTENT_TARGETS[window.location.pathname];
  if (!intentTarget) return;
  const intentKey = `exp:${config.id}:${intentTarget}`;
  if (readStorage(intentKey)) return;
  writeStorage(intentKey, activeVariant);
  emit('nav_intent', intentTarget);
}
