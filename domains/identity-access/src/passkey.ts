/** The product-facing categories Docket can infer from stored WebAuthn registration facts. */
export type PasskeyAuthenticatorKind =
  'synced' | 'device' | 'security-key' | 'nearby-device' | 'unknown';

/** The WebAuthn registration facts used to classify a passkey without guessing its brand. */
export interface PasskeyAuthenticatorFacts {
  readonly deviceType?: string | null | undefined;
  readonly backedUp?: boolean | null | undefined;
  readonly transports?: string | readonly string[] | null | undefined;
}

/** Normalize Better Auth's comma-separated transport storage into individual transport names. */
function normalizedTransports(
  transports: PasskeyAuthenticatorFacts['transports'],
): ReadonlySet<string> {
  const values = typeof transports === 'string' ? transports.split(',') : (transports ?? []);
  return new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean));
}

/**
 * Classify a passkey by how its authenticator works rather than by an unreliable provider guess.
 *
 * @param facts - The device, backup, and transport facts stored by Better Auth.
 * @returns The narrow authenticator category Docket can support with the available evidence.
 */
export function passkeyAuthenticatorKind(
  facts: PasskeyAuthenticatorFacts,
): PasskeyAuthenticatorKind {
  const transports = normalizedTransports(facts.transports);
  const hasExternalHardware =
    transports.has('usb') || transports.has('nfc') || transports.has('ble');

  if (hasExternalHardware && !transports.has('internal')) return 'security-key';
  if (facts.deviceType === 'multiDevice' || facts.backedUp) return 'synced';
  if (transports.has('internal')) return 'device';
  if (transports.has('hybrid')) return 'nearby-device';
  return 'unknown';
}

/**
 * Return the concise label shown beside an authenticator-kind icon.
 *
 * @param kind - The inferred authenticator category.
 * @returns The user-facing category label.
 */
export function passkeyAuthenticatorKindLabel(kind: PasskeyAuthenticatorKind): string {
  switch (kind) {
    case 'synced':
      return 'Synced passkey';
    case 'device':
      return 'Device passkey';
    case 'security-key':
      return 'Security key';
    case 'nearby-device':
      return 'Nearby-device passkey';
    case 'unknown':
      return 'Passkey';
  }
}

/**
 * Where a passkey lives, as people know it: the credential manager or hardware that holds it.
 * `password-manager` covers every other named provider (1Password, Bitwarden, Samsung Pass…).
 */
export type PasskeyProvider =
  | 'google-password-manager'
  | 'icloud-keychain'
  | 'windows-hello'
  | 'security-key'
  | 'password-manager'
  | 'unknown';

/** The operating system family a registration came from, when the client named one. */
export type PasskeyPlatform = 'apple' | 'android' | 'windows' | 'other';

/** Evidence for {@link passkeyProvider}: the AAGUID catalog's name plus the WebAuthn facts. */
export interface PasskeyProviderFacts extends PasskeyAuthenticatorFacts {
  /** The provider name the AAGUID catalog returned, if the AAGUID was known. */
  readonly authenticatorName?: string | null | undefined;
  /** The registering platform; only known at registration time, from the User-Agent. */
  readonly platform?: PasskeyPlatform | null | undefined;
}

/** Hardware authenticator brands whose catalog names identify a security key. */
const SECURITY_KEY_NAMES =
  /yubikey|security key|titan|feitian|solokey|nitrokey|token2|onlykey|trustkey|kensington|thetis|hyper ?fido/i;

/** Classify a provider the AAGUID catalog named. */
function namedProvider(name: string): PasskeyProvider {
  if (/google password manager/i.test(name)) return 'google-password-manager';
  if (/icloud keychain|apple passwords/i.test(name)) return 'icloud-keychain';
  if (/windows hello/i.test(name)) return 'windows-hello';
  if (SECURITY_KEY_NAMES.test(name)) return 'security-key';
  return 'password-manager';
}

/**
 * Identify which provider holds a passkey.
 *
 * A known AAGUID decides it. Without one (Apple and some browsers report the all-zero AAGUID under
 * `attestation: "none"`), external transports mean a security key, and a synced passkey made on an
 * Apple or Android device is taken to be in iCloud Keychain or Google Password Manager, the system
 * defaults there. That last step is an inference, so the name it seeds stays editable.
 *
 * @param facts - The catalog name, registering platform, and stored WebAuthn facts.
 * @returns The provider category.
 */
export function passkeyProvider(facts: PasskeyProviderFacts): PasskeyProvider {
  const name = facts.authenticatorName?.trim();
  if (name) return namedProvider(name);
  const kind = passkeyAuthenticatorKind(facts);
  if (kind === 'security-key') return 'security-key';
  if (kind === 'synced' && facts.platform === 'apple') return 'icloud-keychain';
  if (kind === 'synced' && facts.platform === 'android') return 'google-password-manager';
  if (kind === 'device' && facts.platform === 'windows') return 'windows-hello';
  return 'unknown';
}

/**
 * The provider's own name, for a default passkey name and the provider line in passkey lists.
 *
 * @param provider - The provider category.
 * @returns Its user-facing name, or `undefined` when no single name fits.
 */
export function passkeyProviderLabel(provider: PasskeyProvider): string | undefined {
  switch (provider) {
    case 'google-password-manager':
      return 'Google Password Manager';
    case 'icloud-keychain':
      return 'iCloud Keychain';
    case 'windows-hello':
      return 'Windows Hello';
    case 'security-key':
      return 'Security key';
    case 'password-manager':
    case 'unknown':
      return undefined;
  }
}
