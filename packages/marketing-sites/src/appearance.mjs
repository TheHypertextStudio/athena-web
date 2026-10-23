/** @typedef {'system' | 'light' | 'dark'} Appearance */
/** Validate a stored or requested appearance without interpreting arbitrary values. @param {unknown} value @returns {Appearance} */
export function parseAppearance(value) {
  return value === 'light' || value === 'dark' ? value : 'system';
}
/** Resolve an appearance against the operating system. @param {Appearance} choice @param {boolean} dark @returns {'light' | 'dark'} */
export function resolveAppearance(choice, dark) {
  return choice === 'system' ? (dark ? 'dark' : 'light') : choice;
}
/** Read an optional preference without making storage a requirement. @param {() => Pick<Storage, 'getItem'>} storage @returns {Appearance} */
export function readAppearance(storage) {
  try {
    return parseAppearance(storage().getItem('studio-site-appearance'));
  } catch {
    return 'system';
  }
}
/** Store an optional preference; false means the current visit only. @param {() => Pick<Storage, 'setItem'>} storage @param {Appearance} choice @returns {boolean} */
export function saveAppearance(storage, choice) {
  try {
    storage().setItem('studio-site-appearance', choice);
    return true;
  } catch {
    return false;
  }
}
