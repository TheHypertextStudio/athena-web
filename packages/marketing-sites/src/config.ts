/** Default Android application identifier for Docket Play validation. */
export const DEFAULT_ANDROID_PACKAGE_ID = 'studio.hypertext.apps.docket';

/** Accept only the Google Play web origin, with no port or embedded credentials. */
function isGooglePlayOrigin(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.hostname === 'play.google.com' &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  );
}

/**
 * Validate an optional Google Play listing or open-testing track URL.
 * Rejects empty strings, non-HTTPS schemes, credentials, ports, or mismatched app IDs.
 */
export function resolveAndroidPlayStoreUrl(
  candidate: string | undefined,
  packageId: string = DEFAULT_ANDROID_PACKAGE_ID,
): string {
  const value = candidate?.trim() ?? '';
  if (!value) return '';
  try {
    const url = new URL(value);
    const isListing =
      url.pathname === '/store/apps/details' && url.searchParams.get('id') === packageId;
    const isTestingTrack = url.pathname === `/apps/testing/${packageId}`;
    return isGooglePlayOrigin(url) && (isListing || isTestingTrack) ? value : '';
  } catch {
    return '';
  }
}

/** Accept only absolute HTTP or HTTPS web destinations with no embedded credentials. */
export function webUrl(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Site destinations must use HTTP or HTTPS without credentials.');
  }
  return url.href;
}

/** Refuse a public build containing private preview, workers.dev, or loopback addresses. */
export function assertPublicUrls(urls: readonly string[]): void {
  for (const value of urls) {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost') ||
      url.hostname.endsWith('.workers.dev')
    ) {
      throw new Error(
        'Public site builds require production HTTPS destinations without loopback or workers.dev hosts.',
      );
    }
  }
}
