import { initializeNavigation } from '@docket/marketing-sites/navigation';

initializeNavigation({ collapseAt: 740 });

const footer = document.querySelector<HTMLElement>('.page-footer');
const wordmark = footer?.querySelector('.constructed-word');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

if (footer && wordmark) {
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (reducedMotion.matches) return;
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
