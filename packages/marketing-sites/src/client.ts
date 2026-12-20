/* global document, window, HTMLFieldSetElement, HTMLInputElement */
import {
  parseAppearance,
  readAppearance,
  resolveAppearance,
  saveAppearance,
} from './appearance.ts';

/** Attach optional appearance controls. Content and destinations are server-rendered HTML. */
export function initializeAppearance(): void {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const requested = new URL(window.location.href).searchParams.get('theme');
  let choice =
    requested === null ? readAppearance(() => window.localStorage) : parseAppearance(requested);
  const controls = document.querySelector('[data-appearance]');
  if (!(controls instanceof HTMLFieldSetElement)) return;
  controls.hidden = false;
  const apply = (): void => {
    document.documentElement.dataset['theme'] = resolveAppearance(choice, media.matches);
    controls.querySelectorAll('input').forEach((input) => {
      input.checked = input.value === choice;
    });
  };
  controls.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    choice = parseAppearance(event.target.value);
    saveAppearance(() => window.localStorage, choice);
    const url = new URL(window.location.href);
    url.searchParams.delete('theme');
    window.history.replaceState(null, '', url);
    apply();
  });
  media.addEventListener('change', apply);
  apply();
}
