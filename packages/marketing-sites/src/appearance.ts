export type Appearance = 'system' | 'light' | 'dark';

/** Validate a stored or requested appearance without interpreting arbitrary values. */
export function parseAppearance(value: unknown): Appearance {
  return value === 'light' || value === 'dark' ? value : 'system';
}

/** Resolve an appearance against the operating system color-scheme preference. */
export function resolveAppearance(choice: Appearance, dark: boolean): 'light' | 'dark' {
  return choice === 'system' ? (dark ? 'dark' : 'light') : choice;
}

/** Read an optional preference without making storage a requirement. */
export function readAppearance(storage: () => Pick<Storage, 'getItem'>): Appearance {
  try {
    return parseAppearance(storage().getItem('studio-site-appearance'));
  } catch {
    return 'system';
  }
}

/** Store an optional preference; returns false when persistence is unavailable. */
export function saveAppearance(
  storage: () => Pick<Storage, 'setItem'>,
  choice: Appearance,
): boolean {
  try {
    storage().setItem('studio-site-appearance', choice);
    return true;
  } catch {
    return false;
  }
}
