/** Which redirect URIs an OAuth client's own metadata document may declare for a native app. */
import { isNativePrivateUseRedirectUri } from '@better-auth/core/utils/redirect-uri';

/**
 * Whether `url` is an app's own URL scheme, such as `com.raycast:/oauth` or
 * `cursor://anysphere.cursor-mcp/oauth/callback`.
 *
 * @remarks
 * This is the rule dynamic client registration applies, so a client is not turned away for
 * describing itself in a document instead. It also takes an address with no path, such as
 * `raycast://mcp-oauth-callback`, which Raycast publishes. Web, script and browser schemes are
 * never app schemes.
 *
 * @param url - A parsed redirect URI.
 * @returns whether the URI opens an app through a scheme of its own.
 */
export function isAppSchemeRedirectUri(url: URL): boolean {
  const withPath = url.pathname === '' && url.host !== '' ? new URL(`${url.href}/`) : url;
  return isNativePrivateUseRedirectUri(withPath);
}
