import {
  passkeyAuthenticatorKind,
  passkeyAuthenticatorKindLabel,
  passkeyProvider,
  passkeyProviderLabel,
  type PasskeyAuthenticatorFacts,
  type PasskeyPlatform,
  type PasskeyProvider,
} from '@docket/identity-access/passkey';
import aaguids from 'aaguids';
import Bowser from 'bowser';

/** The all-zero AAGUID privacy-preserving authenticators report instead of their model. */
const ANONYMOUS_AAGUID = '00000000-0000-0000-0000-000000000000';

/** The registration evidence available after Better Auth verifies a new credential. */
export interface PasskeyLabelFacts extends PasskeyAuthenticatorFacts {
  readonly aaguid?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
  /**
   * The passkey's saved name. When it is still exactly a provider default (such as "iCloud
   * Keychain", inferred at registration from the User-Agent), it stands in for the platform
   * evidence a stored row no longer has.
   */
  readonly storedName?: string | null | undefined;
}

/** Provider defaults a saved name can still be, mapped back to their provider. */
const PROVIDER_DEFAULT_NAMES = new Map<string, PasskeyProvider>(
  (
    ['google-password-manager', 'icloud-keychain', 'windows-hello', 'security-key'] as const
  ).flatMap((provider) => {
    const label = passkeyProviderLabel(provider);
    return label ? [[label, provider] as const] : [];
  }),
);

/**
 * Name the authenticator an AAGUID identifies, from the community passkey-authenticator-aaguids
 * list (FIDO MDS entries plus the platform and password-manager providers), via the `aaguids`
 * package, which republishes that list as it changes.
 *
 * @param aaguid - The AAGUID from the registration's attested credential data.
 * @returns The provider or model name, or `undefined` for an unknown or all-zero AAGUID.
 */
export function authenticatorName(aaguid: string | null | undefined): string | undefined {
  const normalized = aaguid?.trim().toLowerCase();
  if (!normalized || normalized === ANONYMOUS_AAGUID) return undefined;
  return aaguids[normalized];
}

/** The operating system family a User-Agent names, for providers the AAGUID doesn't reveal. */
function platformOf(userAgent: string | null | undefined): PasskeyPlatform | undefined {
  if (!userAgent?.trim()) return undefined;
  const os = Bowser.getParser(userAgent).getOSName(true);
  if (os === 'macos' || os === 'ios') return 'apple';
  if (os === 'android') return 'android';
  if (os === 'windows') return 'windows';
  return os ? 'other' : undefined;
}

/** Build a stable browser and operating-system label from an HTTP User-Agent header. */
function browserLabel(userAgent: string | null | undefined): string | undefined {
  if (!userAgent?.trim()) return undefined;
  const parser = Bowser.getParser(userAgent);
  const browser = parser.getBrowserName();
  const operatingSystem = parser.getOSName();
  if (browser && operatingSystem) return `${browser} on ${operatingSystem}`;
  return browser || operatingSystem || undefined;
}

/**
 * Identify the provider that holds a passkey from its stored facts; the registering platform, when
 * known, fills in providers that report the all-zero AAGUID.
 *
 * @param facts - The AAGUID, optional User-Agent, and WebAuthn registration facts.
 * @returns The provider category.
 */
export function identifyPasskeyProvider(facts: PasskeyLabelFacts): PasskeyProvider {
  const defaulted = facts.storedName
    ? PROVIDER_DEFAULT_NAMES.get(facts.storedName.trim())
    : undefined;
  if (defaulted && !authenticatorName(facts.aaguid)) return defaulted;
  return passkeyProvider({
    ...facts,
    authenticatorName: authenticatorName(facts.aaguid),
    platform: platformOf(facts.userAgent),
  });
}

/**
 * Derive the default name for a new passkey: the model or provider the AAGUID names (such as
 * "YubiKey 5 Series with NFC" or "1Password"), else the provider inferred from the platform (such
 * as "iCloud Keychain"), else the browser and operating system, else the authenticator kind. The
 * person can rename it as it is created.
 *
 * @param facts - The authenticator identifier, request User-Agent, and WebAuthn registration facts.
 * @returns The default passkey name.
 */
export function derivePasskeyLabel(facts: PasskeyLabelFacts): string {
  const named = authenticatorName(facts.aaguid);
  if (named) return named;
  const provider = passkeyProviderLabel(identifyPasskeyProvider(facts));
  if (provider) return provider;
  return (
    browserLabel(facts.userAgent) ?? passkeyAuthenticatorKindLabel(passkeyAuthenticatorKind(facts))
  );
}
