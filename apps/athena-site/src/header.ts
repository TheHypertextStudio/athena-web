import { initializeNavigation } from '@docket/marketing-sites/navigation';

initializeNavigation({ collapseAt: 640 });

const illustrations = document.querySelectorAll('.story-scene');
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    }
  },
  { threshold: 0.2 },
);
illustrations.forEach((illustration) => {
  observer.observe(illustration);
});
