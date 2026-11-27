/** Reveal the directory material with ordinary document scrolling, without moving reading text. */
const footer = document.querySelector<HTMLElement>('.closing-athena');
const stage = footer?.querySelector<HTMLElement>('.closing-stage');
const directorySurface = footer?.querySelector<HTMLElement>('.closing-directory-surface');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let scheduled = false;
let visible = true;

/** Update only the decorative material; links remain in normal reading and tab order. */
function paintReveal(): void {
  scheduled = false;
  if (!visible || !footer || !stage || !footer.classList.contains('has-reveal')) return;
  // Leave the surface intact until the footer occupies 45% of the viewport.
  const start = window.innerHeight * 0.55;
  const distance = Math.max(1, window.innerHeight * 0.5);
  const progress = Math.max(
    0,
    Math.min(1, (start - footer.getBoundingClientRect().top) / distance),
  );
  stage.style.setProperty('--reveal', String(progress * progress * (3 - 2 * progress)));
}

/** Coalesce scroll events into a single visual update. */
function requestReveal(): void {
  if (scheduled) return;
  scheduled = true;
  window.requestAnimationFrame(paintReveal);
}

/** Measure the curved surface without changing the footer's natural document height. */
function measureReveal(): void {
  if (!footer || !stage || !directorySurface) return;
  const enabled = !reducedMotion.matches;
  footer.classList.toggle('has-reveal', enabled);
  if (!enabled) stage.style.setProperty('--reveal', '1');
  const surface = stage.getBoundingClientRect();
  const target = directorySurface.getBoundingClientRect();
  stage
    .querySelectorAll<HTMLElement>('.closing-invitation h2, .closing-invitation > p')
    .forEach((text) => {
      text.style.setProperty('--copy-top', `${text.getBoundingClientRect().top - surface.top}px`);
    });
  stage.style.setProperty('--reveal-top', `${target.top - surface.top}px`);
  stage.style.setProperty('--reveal-right', `${surface.right - target.right}px`);
  stage.style.setProperty('--reveal-bottom', `${surface.bottom - target.bottom}px`);
  stage.style.setProperty('--reveal-left', `${target.left - surface.left}px`);
  requestReveal();
}

if (footer && stage && directorySurface) {
  measureReveal();
  window.addEventListener('scroll', requestReveal, { passive: true });
  window.addEventListener('resize', measureReveal);
  window.visualViewport?.addEventListener('resize', measureReveal);
  window.addEventListener('pageshow', measureReveal);
  reducedMotion.addEventListener('change', measureReveal);
  void document.fonts.ready.then(measureReveal);
  new ResizeObserver(measureReveal).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) requestReveal();
  }).observe(footer);
}
