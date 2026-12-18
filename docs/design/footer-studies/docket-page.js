/* global document, window, IntersectionObserver */
import { constructedWordmark, setupLayerMotion } from './layer-motion.js';

const header = document.querySelector('.page-header');
const top = document.querySelector('#top');
const menu = document.querySelector('.menu-button');
const navigation = document.querySelector('#site-navigation');
const phone = window.matchMedia('(max-width: 700px)');

/** Close the phone navigation, optionally returning keyboard focus to its trigger. */
function closeMenu(returnFocus = false) {
  header?.classList.remove('menu-open');
  menu?.setAttribute('aria-expanded', 'false');
  if (returnFocus) menu?.focus();
}

if (header && top) {
  new IntersectionObserver(([entry]) => {
    header.classList.toggle('is-scrolled', !entry.isIntersecting);
  }).observe(top);
}

if (menu && navigation) {
  menu.addEventListener('click', () => {
    const open = menu.getAttribute('aria-expanded') !== 'true';
    menu.setAttribute('aria-expanded', String(open));
    header?.classList.toggle('menu-open', open);
    if (open) navigation.querySelector('a')?.focus();
  });
  navigation.addEventListener('click', (event) => {
    if (event.target.closest('a')) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') closeMenu(true);
  });
  document.addEventListener('click', (event) => {
    if (!header?.contains(event.target)) closeMenu();
  });
  phone.addEventListener('change', () => closeMenu());
}

const footer = document.querySelector('.page-footer');
const wordmark = footer?.querySelector('.constructed-word');
if (footer && wordmark) {
  const template = document.createElement('template');
  template.innerHTML = constructedWordmark();
  wordmark.replaceChildren(...template.content.firstElementChild.childNodes);
  setupLayerMotion(footer);
}

if (footer && header) {
  new IntersectionObserver(
    ([entry]) => {
      const hide = entry.intersectionRatio >= 0.45;
      header.classList.toggle('at-footer', hide);
      header.inert = hide;
      if (hide) closeMenu();
    },
    { threshold: [0, 0.45] },
  ).observe(footer);
}
