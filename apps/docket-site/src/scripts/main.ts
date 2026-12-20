import { initializeHeadlineExperiment } from '@docket/marketing-sites/experiments';
import { initializeNavigation } from '@docket/marketing-sites/navigation';
import { HERO_TITLE_EXPERIMENT } from '../data/experiments.ts';

initializeNavigation({ collapseAt: 740 });
initializeHeadlineExperiment(HERO_TITLE_EXPERIMENT);

const header = document.querySelector<HTMLElement>('[data-site-header]');
const siteNav = header?.querySelector<HTMLElement>('[data-site-nav]');
const navSheet = header?.querySelector<HTMLElement>('[data-nav-sheet]');
const menuToggle = header?.querySelector<HTMLButtonElement>('[data-menu-toggle]');
const mobileSubviewPanel = navSheet?.querySelector<HTMLElement>('[data-mobile-subview-panel]');
const mobileSubviewTitle = navSheet?.querySelector<HTMLElement>('[data-mobile-subview-title]');
const mobileSubviewBack = navSheet?.querySelector<HTMLButtonElement>('[data-mobile-subview-back]');
const mobileSubviewGroups = navSheet?.querySelectorAll<HTMLElement>('[data-mobile-subview-group]');
const panel = header?.querySelector<HTMLElement>('[data-desktop-nav-panel]');
const triggers = header?.querySelectorAll<HTMLAnchorElement>('[data-site-nav] a[data-nav-panel]');
const groups = panel?.querySelectorAll<HTMLElement>('[data-panel-group]');
const desktop = window.matchMedia('(min-width: 741px)');

let activeMobileTrigger: HTMLAnchorElement | null = null;

const resetMobileSubview = (restoreFocus = false): void => {
  if (!navSheet || !mobileSubviewPanel || !mobileSubviewGroups) return;
  delete navSheet.dataset['mobileSubview'];
  mobileSubviewPanel.hidden = true;
  for (const group of mobileSubviewGroups) {
    group.hidden = true;
  }
  const trigger = activeMobileTrigger;
  activeMobileTrigger = null;
  if (restoreFocus && trigger) trigger.focus({ preventScroll: true });
};

const closeMobileMenu = (): void => {
  resetMobileSubview(false);
  header?.classList.remove('menu-open');
  menuToggle?.setAttribute('aria-expanded', 'false');
};

siteNav?.addEventListener(
  'click',
  (event) => {
    if (desktop.matches) return;
    if (!(event.target instanceof window.Element)) return;
    const trigger = event.target.closest<HTMLAnchorElement>('a[data-nav-panel]');
    if (!trigger) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const key = trigger.dataset['navPanel'];
    if (!key || !navSheet || !mobileSubviewPanel || !mobileSubviewGroups) return;
    let found = false;
    for (const group of mobileSubviewGroups) {
      const match = group.dataset['mobileSubviewGroup'] === key;
      group.hidden = !match;
      if (match) found = true;
    }
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    activeMobileTrigger = trigger;
    const label = trigger.querySelector('.nav-link-label')?.textContent.trim();
    if (mobileSubviewTitle && label) mobileSubviewTitle.textContent = label;
    navSheet.dataset['mobileSubview'] = key;
    mobileSubviewPanel.hidden = false;
    mobileSubviewBack?.focus({ preventScroll: true });
  },
  { capture: true },
);

mobileSubviewBack?.addEventListener('click', () => {
  resetMobileSubview(true);
});

navSheet?.addEventListener('click', (event) => {
  if (!(event.target instanceof window.Element)) return;
  const link = event.target.closest(
    'a.mobile-nav-secondary-link, a.mobile-nav-athena, a.mobile-subview-cell',
  );
  if (!link) return;
  closeMobileMenu();
});

menuToggle?.addEventListener('click', () => {
  if (!header?.classList.contains('menu-open')) resetMobileSubview(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && navSheet?.dataset['mobileSubview']) {
    resetMobileSubview(false);
  }
});

document.addEventListener('pointerdown', (event) => {
  if (event.target instanceof window.Node && header && !header.contains(event.target)) {
    resetMobileSubview(false);
  }
});

desktop.addEventListener('change', () => {
  if (desktop.matches) resetMobileSubview(false);
});

if (header && panel && triggers?.length && groups?.length) {
  const closePanel = (): void => {
    panel.hidden = true;
    header.classList.remove('panel-open');
    groups.forEach((group) => {
      group.hidden = true;
    });
    triggers.forEach((trigger) => {
      delete trigger.dataset['panelActive'];
    });
  };

  const openPanel = (key: string): void => {
    if (!desktop.matches) return;
    let found = false;
    for (const group of groups) {
      const match = group.dataset['panelGroup'] === key;
      group.hidden = !match;
      if (match) found = true;
    }
    if (!found) {
      closePanel();
      return;
    }
    panel.hidden = false;
    header.classList.add('panel-open');
    triggers.forEach((trigger) => {
      if (trigger.dataset['navPanel'] === key) trigger.dataset['panelActive'] = 'true';
      else delete trigger.dataset['panelActive'];
    });
  };

  triggers.forEach((trigger) => {
    const key = trigger.dataset['navPanel'];
    if (!key) return;
    trigger.addEventListener('mouseenter', () => {
      openPanel(key);
    });
    trigger.addEventListener('focusin', () => {
      openPanel(key);
    });
  });

  header.addEventListener('mouseleave', closePanel);
  header.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof window.Node) || !header.contains(event.relatedTarget)) {
      closePanel();
    }
  });
  panel.addEventListener('click', (event) => {
    if (event.target instanceof window.Element && event.target.closest('a')) closePanel();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) closePanel();
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof window.Node && !header.contains(event.target)) closePanel();
  });
  desktop.addEventListener('change', () => {
    if (!desktop.matches) closePanel();
  });
}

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
