/**
 * The keys that open the create composer from anywhere in Docket.
 *
 * @remarks
 * Cmd+N on Apple platforms and Ctrl+N elsewhere is the platform's own "new" chord, but browsers
 * keep it for "new window" in an ordinary tab and never show it to the page. A page receives it
 * only in an installed app window. `C` works in both, so it is the key a tab advertises.
 */

/** Focus targets where a plain letter belongs to what the person is typing or choosing. */
const TEXT_TARGET_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="textbox"]',
  '[role="combobox"]',
  '[role="listbox"]',
].join(',');

/** Surfaces that own the keyboard while they are open. */
const OPEN_OVERLAY_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"]',
  '[role="menu"][data-state="open"]',
  '[aria-modal="true"]',
].join(',');

/** Display modes in which the page runs in its own window, without the browser's own chrome. */
const INSTALLED_DISPLAY_QUERY =
  '(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)';

/** Whether the platform's command modifier is Cmd rather than Ctrl. */
function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/**
 * Whether a keydown is the platform's "new" chord.
 *
 * @remarks
 * Ctrl+N is not accepted on Apple platforms, where it moves the caret down a line in text fields.
 */
export function isNewChord(event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey || event.key.toLowerCase() !== 'n') return false;
  return isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Whether a keydown is an unmodified `C` that nothing under focus wants. */
export function isCreateKey(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== 'c' || event.isComposing) return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  return !(event.target instanceof Element && event.target.closest(TEXT_TARGET_SELECTOR));
}

/** Whether a dialog, menu, or popover is open over the page. */
export function overlayIsOpen(): boolean {
  return document.querySelector(OPEN_OVERLAY_SELECTOR) !== null;
}

/**
 * The create shortcut that works in this window, as a key hint.
 *
 * @remarks
 * The palette builds its rows during server rendering too, where no window exists to ask. It only
 * shows them once opened in the browser, so the server's answer never reaches the screen.
 */
export function createShortcutLabel(): string {
  if (typeof window === 'undefined') return 'C';
  if (!window.matchMedia(INSTALLED_DISPLAY_QUERY).matches) return 'C';
  return isApplePlatform() ? '⌘N' : 'Ctrl N';
}
