/* global IntersectionObserver, matchMedia */
const contours = await fetch('assets/docket-contours.json').then((response) => response.json());

let disposeMotion;

/** Build a font-derived vector wordmark whose letter contours can draw before filling. */
export function constructedWordmark() {
  const paths = contours.paths
    .map((d, i) => `<path d="${d}" pathLength="1" style="--letter:${i}"></path>`)
    .join('');
  return `<a class="constructed-word" href="https://clearthedocket.com/" aria-label="Docket home"><svg viewBox="${contours.viewBox}" aria-hidden="true" focusable="false"><g class="word-guide">${paths}</g><g class="word-contours">${paths}</g></svg></a>`;
}

/** Compose the selected layer study while preserving the real footer navigation groups. */
export function layerTemplate(id, { cta, directory, credit }) {
  return `<div class="layer-back">${constructedWordmark()}<p class="layer-purpose">A source of truth for work.<br>For humans and agents.</p></div><div class="layer-front"><div class="layer-intro">${cta('Plan the work.<br>Execute at scale.')}</div>${directory()}<div class="layer-credit">${credit()}</div></div>`;
}

/** Animate once on entry; reduced motion always receives the completed, filled mark. */
export function setupLayerMotion(footer) {
  disposeMotion?.();
  if (!footer) return;
  const controller = new AbortController();
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let played = false;
  const observer = new IntersectionObserver(
    (entries) => {
      if (played || preference.matches || !entries.some((entry) => entry.isIntersecting)) return;
      played = true;
      footer.classList.add('is-drawing');
      footer.classList.remove('motion-pending');
      observer.disconnect();
    },
    { threshold: 0.08 },
  );
  const settle = () => {
    if (!preference.matches) return;
    footer.classList.remove('motion-pending', 'is-drawing');
    observer.disconnect();
  };
  if (!preference.matches) {
    footer.classList.add('motion-pending');
    observer.observe(footer);
  }
  preference.addEventListener('change', settle, { signal: controller.signal });
  disposeMotion = () => {
    controller.abort();
    observer.disconnect();
  };
}
