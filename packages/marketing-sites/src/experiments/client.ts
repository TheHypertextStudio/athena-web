import { findVariant, parseCookie } from './assign.ts';
import type { ExperimentBeaconPayload, ExperimentEventKind, HeadlineExperiment } from './types.ts';

const BEACON_ENDPOINT = '/api/exp';
const INTENT_TARGETS: Readonly<Record<string, string>> = {
  '/pricing/': 'pricing-page',
  '/download/': 'download-page',
};

function applyHeadlineDom(targetId: string, lines: readonly [string, string]): void {
  const el = document.getElementById(targetId);
  if (!el) return;
  const fragment = document.createDocumentFragment();
  fragment.append(document.createTextNode(`${lines[0]} `));
  fragment.append(document.createElement('br'));
  fragment.append(document.createTextNode(` ${lines[1]}`));
  el.replaceChildren(fragment);
}

function sendBeacon(payload: ExperimentBeaconPayload): void {
  if (typeof navigator.sendBeacon !== 'function') return;
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  navigator.sendBeacon(BEACON_ENDPOINT, blob);
}

function trackIntentPage(
  experiment: HeadlineExperiment,
  variantId: string,
  emit: (event: ExperimentEventKind, target: string) => void,
): void {
  const target = INTENT_TARGETS[window.location.pathname];
  if (!target) return;
  const storageKey = `exp:${experiment.id}:${target}`;
  try {
    if (window.sessionStorage.getItem(storageKey)) return;
    window.sessionStorage.setItem(storageKey, variantId);
  } catch {
    return;
  }
  emit('nav_intent', target);
}

/** Support `utm_content` headline matching on static pages and emit CTA and intent beacons. */
export function initializeHeadlineExperiment(experiment: HeadlineExperiment): void {
  const root = document.documentElement;
  const source = root.dataset['expSource'];
  if (source === 'bot') return;

  const utmId = new URLSearchParams(window.location.search).get(experiment.queryParam);
  const utmVariant = findVariant(experiment, utmId);
  if (utmVariant && source !== 'utm') {
    applyHeadlineDom(experiment.targetId, utmVariant.lines);
    document.title = utmVariant.title;
    root.dataset['expVariant'] = utmVariant.id;
    root.dataset['expSource'] = 'utm';
  }

  const activeVariant =
    findVariant(experiment, root.dataset['expVariant']) ??
    findVariant(experiment, parseCookie(document.cookie, experiment.cookieName));
  if (!activeVariant) return;

  const emit = (event: ExperimentEventKind, target: string): void => {
    sendBeacon({
      experiment: experiment.id,
      variant: activeVariant.id,
      event,
      target,
      path: window.location.pathname,
    });
  };

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof window.Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[data-exp-cta]');
    const target = link?.dataset['expCta'];
    if (target) emit('cta_click', target);
  });

  trackIntentPage(experiment, activeVariant.id, emit);
}
