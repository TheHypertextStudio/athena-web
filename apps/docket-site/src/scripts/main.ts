import { initializeHeadlineExperiment } from '@docket/marketing-sites/experiments';
import { initializeNavigation } from '@docket/marketing-sites/navigation';

initializeNavigation({ collapseAt: 740 });
initializeHeadlineExperiment({ id: 'hero-title', cookieName: 'docket_exp_hero' });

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

/** Show the group for `key` and hide the rest. Returns false when no group matches. */
const showOnlyGroup = (
  groupElements: NodeListOf<HTMLElement>,
  attribute: 'mobileSubviewGroup' | 'panelGroup',
  key: string,
): boolean => {
  let found = false;
  for (const group of groupElements) {
    const match = group.dataset[attribute] === key;
    group.hidden = !match;
    if (match) found = true;
  }
  return found;
};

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

/** Open the subview a mobile menu link names. Returns false when the link has none. */
const openMobileSubview = (trigger: HTMLAnchorElement): boolean => {
  const key = trigger.dataset['navPanel'];
  if (!key || !navSheet || !mobileSubviewPanel || !mobileSubviewGroups) return false;
  if (!showOnlyGroup(mobileSubviewGroups, 'mobileSubviewGroup', key)) return false;
  activeMobileTrigger = trigger;
  const label = trigger.querySelector('.nav-link-label')?.textContent.trim();
  if (mobileSubviewTitle && label) mobileSubviewTitle.textContent = label;
  navSheet.dataset['mobileSubview'] = key;
  mobileSubviewPanel.hidden = false;
  mobileSubviewBack?.focus({ preventScroll: true });
  return true;
};

siteNav?.addEventListener(
  'click',
  (event) => {
    if (desktop.matches) return;
    if (!(event.target instanceof window.Element)) return;
    const trigger = event.target.closest<HTMLAnchorElement>('a[data-nav-panel]');
    if (!trigger) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!openMobileSubview(trigger)) return;
    event.preventDefault();
    event.stopPropagation();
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
    if (!showOnlyGroup(groups, 'panelGroup', key)) {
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
const compactViewport = window.matchMedia('(max-width: 740px)');

if (footer && wordmark) {
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (reducedMotion.matches || compactViewport.matches) return;
      if (entry.isIntersecting) {
        footer.classList.remove('motion-pending');
        footer.classList.add('is-drawing');
        observer.disconnect();
      }
    },
    { threshold: 0.1 },
  );

  function applyMotion(): void {
    if (!footer || !wordmark) return;
    observer.disconnect();
    footer.classList.remove('motion-pending', 'is-drawing');
    if (reducedMotion.matches || compactViewport.matches) return;
    footer.classList.add('motion-pending');
    observer.observe(wordmark);
  }

  applyMotion();
  reducedMotion.addEventListener('change', applyMotion);
  compactViewport.addEventListener('change', applyMotion);
}

const legalToc = document.querySelector<HTMLDetailsElement>('[data-legal-toc]');
legalToc?.addEventListener('click', (event) => {
  if (event.target instanceof window.Element && event.target.closest('a')) {
    legalToc.open = false;
  }
});
