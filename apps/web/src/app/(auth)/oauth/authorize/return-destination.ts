/** How the consent screen names the hosts and addresses in an authorization request. */

/** The hostname of an absolute URL, or `null` when the value is absent or unparseable. */
export function hostOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

/**
 * Where the browser goes after a decision, as a person would name it.
 *
 * @remarks
 * A loopback address and an app's own URL scheme both open the requesting client on this device.
 *
 * @returns the destination, or `null` when the redirect URI is absent or unparseable.
 */
export function returnDestinationFor(
  redirectUri: string | null,
  displayName: string,
): string | null {
  if (!redirectUri) return null;
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return null;
  }
  const isWebAddress = url.protocol === 'https:' || url.protocol === 'http:';
  if (!isWebAddress || isLoopbackHost(url.hostname)) return `${displayName} on this device`;
  return url.hostname;
}

/** Whether a callback host refers back to the device running the requesting client. */
function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '[::1]' || host === 'localhost';
}
