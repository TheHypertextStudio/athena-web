/* global document, window */
/** Enhance ordinary navigation with a responsive, nonmodal menu.
 * Content remains reachable when JavaScript is disabled.
 * @param {{ collapseAt?: number }} [options] Collapsed-navigation viewport width;
 * keep it aligned with the consuming site's navigation media query.
 * @returns {void}
 */
export function initializeNavigation({ collapseAt = 800 } = {}) {
  const header = document.querySelector('[data-site-header]');
  const menu = header?.querySelector('[data-menu-toggle]');
  const navigation = header?.querySelector('[data-site-nav]');
  const footer = document.querySelector('body > footer');
  if (!(header instanceof window.HTMLElement)) return;
  const phone = window.matchMedia(`(max-width: ${collapseAt}px)`);
  let scheduled = false;

  /** Close without leaving focus inside hidden navigation. @param {boolean} restore */
  function close(restore = false) {
    if (!(menu instanceof window.HTMLButtonElement)) return;
    const focused = navigation?.contains(document.activeElement);
    header?.classList.remove('menu-open');
    menu.setAttribute('aria-expanded', 'false');
    if (restore || focused) menu.focus({ preventScroll: true });
  }
  /** Apply the surface from the actual document scroll position. */
  function paint() {
    scheduled = false;
    header?.classList.toggle('is-scrolled', window.scrollY > 48);
    const atFooter = footer && footer.getBoundingClientRect().top < window.innerHeight * 0.2;
    header?.classList.toggle(
      'at-footer',
      Boolean(atFooter) && !header.contains(document.activeElement),
    );
  }
  window.addEventListener(
    'scroll',
    () => {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(paint);
    },
    { passive: true },
  );
  window.addEventListener('pageshow', paint);
  paint();
  if (!(menu instanceof window.HTMLButtonElement) || !navigation) return;
  header.dataset['navigationReady'] = 'true';
  menu.hidden = false;
  menu.addEventListener('click', () => {
    const open = menu.getAttribute('aria-expanded') !== 'true';
    menu.setAttribute('aria-expanded', String(open));
    header.classList.toggle('menu-open', open);
    if (open) navigation.querySelector('a')?.focus({ preventScroll: true });
  });
  navigation.addEventListener('click', (event) => {
    if (!(event.target instanceof window.Element) || !event.target.closest('a')) return;
    close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') close(true);
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof window.Node && !header.contains(event.target)) close();
  });
  phone.addEventListener('change', () => close());
}
