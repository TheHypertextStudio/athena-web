/** Browser-only active FedCM transport for a Docket Lattice authorization attempt. */

/** OAuth authorization parameters forwarded through active FedCM. */
export interface LatticeFedCMParams {
  readonly purpose: 'oauth_authorization';
  readonly redirect_uri: string;
  readonly resource: string;
  readonly scope: string;
  readonly state: string;
  readonly code_challenge: string;
  readonly code_challenge_method: 'S256';
}

/** Provider descriptor returned with a Lattice authorization start response. */
export interface LatticeFedCMConfig {
  readonly configUrl: string;
  readonly clientId: string;
  readonly params: LatticeFedCMParams;
}

/** The start response fields consumed by the browser ceremony. */
export interface LatticeAuthorizationStart {
  readonly attemptId: string;
  readonly expiresAt: string;
  readonly authorizationUrl: string;
  readonly fedcm: LatticeFedCMConfig;
}

interface ActiveFedCMProvider {
  readonly configURL: string;
  readonly clientId: string;
  readonly params: Readonly<Record<string, string>>;
}

interface ActiveFedCMIdentityOptions {
  readonly mode: 'active';
  readonly providers: readonly ActiveFedCMProvider[];
}

/** Minimal request shape missing from some TypeScript DOM library versions. */
interface ActiveFedCMRequest {
  readonly signal: AbortSignal;
  readonly identity: ActiveFedCMIdentityOptions;
}

interface FedCMModeProbeRequest {
  readonly identity: object;
}

interface FedCMCredentials {
  get(options: ActiveFedCMRequest | FedCMModeProbeRequest): Promise<unknown>;
}

/** Navigator slice used by the FedCM capability check and ceremony. */
export interface LatticeFedCMNavigator {
  readonly credentials?: FedCMCredentials;
}

/** Injectable browser boundary for deterministic capability and ceremony tests. */
export interface LatticeFedCMEnvironment {
  readonly IdentityCredential?: unknown;
  readonly activeFedCMModeSupported?: boolean;
  readonly navigator?: LatticeFedCMNavigator;
}

/** The UI action selected by one explicit Connect click. */
export type LatticeFedCMResult =
  | { readonly kind: 'redirect'; readonly authorizationUrl: string }
  | { readonly kind: 'code'; readonly authorizationCode: string }
  | { readonly kind: 'fallback'; readonly authorizationUrl: string };

/** Stop waiting for a browser ceremony that never resolves, leaving time for the OAuth redirect. */
const FEDCM_CEREMONY_TIMEOUT_MS = 45_000;

/** Read a non-empty OAuth code from an opaque browser credential. */
function authorizationCode(credential: unknown): string | null {
  if (typeof credential !== 'object' || credential === null) return null;
  const token: unknown = Reflect.get(credential, 'token');
  return typeof token === 'string' && token.length > 0 ? token : null;
}

/**
 * Whether the ceremony ended because Lovelace answered with an error.
 *
 * Browsers reject with `IdentityCredentialError` only for an error the provider returned. A person
 * closing the dialog produces a different exception, so the two can be told apart by name.
 */
function providerRefused(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Reflect.get(error, 'name') === 'IdentityCredentialError'
  );
}

/**
 * Detect active-mode FedCM using Web IDL member-access feature detection.
 *
 * Browsers that understand `identity.mode` read the getter synchronously while converting the
 * request dictionary. The probe's expected rejection is ignored because it is not a ceremony.
 */
export function supportsActiveFedCMMode(credentials: FedCMCredentials): boolean {
  let supported = false;
  const identity = Object.defineProperty({}, 'mode', {
    configurable: true,
    get() {
      supported = true;
      return undefined;
    },
  });

  try {
    void Promise.resolve(credentials.get({ identity })).catch(() => undefined);
  } catch {
    // A synchronous rejection is expected for this deliberately incomplete probe.
  }

  return supported;
}

/**
 * Prefer an active native FedCM ceremony, preserving redirect as an explicit fallback.
 *
 * @remarks
 * Unsupported browsers select redirect immediately because no native dialog was invoked. An error
 * returned by Lovelace also selects redirect: the person chose to continue and the native route
 * cannot finish. A dismissal, a stall, or any other failure returns `fallback`, so closing the
 * native dialog cannot surprise the person with a full-page redirect.
 *
 * @param started - Browser-safe representation of one server-created PKCE attempt.
 * @param environment - Browser capability boundary; injected by tests.
 * @returns A code, a redirect to follow now, or an explicit fallback offer.
 */
export async function requestLatticeFedCM(
  started: LatticeAuthorizationStart,
  environment: LatticeFedCMEnvironment = globalThis as unknown as LatticeFedCMEnvironment,
): Promise<LatticeFedCMResult> {
  const credentials = environment.navigator?.credentials;
  if (!('IdentityCredential' in environment) || typeof credentials?.get !== 'function') {
    return { kind: 'redirect', authorizationUrl: started.authorizationUrl };
  }

  const activeFedCMModeSupported =
    environment.activeFedCMModeSupported ?? supportsActiveFedCMMode(credentials);
  if (!activeFedCMModeSupported) {
    return { kind: 'redirect', authorizationUrl: started.authorizationUrl };
  }

  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const credential = await Promise.race([
      credentials.get({
        signal: controller.signal,
        identity: {
          mode: 'active',
          providers: [
            {
              configURL: started.fedcm.configUrl,
              clientId: started.fedcm.clientId,
              params: started.fedcm.params,
            },
          ],
        },
      }),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, FEDCM_CEREMONY_TIMEOUT_MS);
      }),
    ]);
    const code = authorizationCode(credential);
    return code
      ? { kind: 'code', authorizationCode: code }
      : { kind: 'fallback', authorizationUrl: started.authorizationUrl };
  } catch (error) {
    return {
      kind: providerRefused(error) ? 'redirect' : 'fallback',
      authorizationUrl: started.authorizationUrl,
    };
  } finally {
    clearTimeout(timeout);
  }
}
