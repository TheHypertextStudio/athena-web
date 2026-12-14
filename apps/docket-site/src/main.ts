import { initializeNavigation } from '@docket/marketing-sites/navigation';

initializeNavigation({ collapseAt: 520 });

const footer = document.querySelector<HTMLElement>('.page-footer');
const wordmark = footer?.querySelector('.constructed-word');
const schematic = document.querySelector<HTMLElement>('.hero-schematic');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

if (schematic) {
  const applySchematicMotion = (): void => {
    schematic.classList.remove('schematic-pending', 'schematic-drawing');
    if (reducedMotion.matches) return;
    schematic.classList.add('schematic-pending');
    window.requestAnimationFrame(() => {
      schematic.classList.remove('schematic-pending');
      schematic.classList.add('schematic-drawing');
    });
  };
  applySchematicMotion();
  reducedMotion.addEventListener('change', applySchematicMotion);
}

if (footer && wordmark) {
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (reducedMotion.matches) return;
      // Observe the lettering itself: a tall footer can enter while the mark is
      // still offscreen. Re-arm only after it has completely left the viewport.
      if (entry.intersectionRatio >= 0.65) {
        footer.classList.remove('motion-pending');
        footer.classList.add('is-drawing');
      } else if (!entry.isIntersecting) {
        footer.classList.remove('is-drawing');
        footer.classList.add('motion-pending');
      }
    },
    { threshold: [0, 0.65] },
  );
  /** Reconcile the preference without leaving a partially traced mark on screen. */
  function applyMotion(): void {
    if (!footer || !wordmark) return;
    observer.disconnect();
    footer.classList.remove('motion-pending', 'is-drawing');
    if (reducedMotion.matches) return;
    footer.classList.add('motion-pending');
    observer.observe(wordmark);
  }
  applyMotion();
  reducedMotion.addEventListener('change', applyMotion);
}
