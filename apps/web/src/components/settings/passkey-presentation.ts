/**
 * `settings` — how a passkey row looks: the provider that holds it when Docket can tell (Google
 * Password Manager, iCloud Keychain, Windows Hello, a security key, another password manager),
 * otherwise how its authenticator works (synced, device, nearby device).
 */
import {
  passkeyAuthenticatorKind,
  passkeyAuthenticatorKindLabel,
  passkeyProviderLabel,
  type PasskeyAuthenticatorKind,
  type PasskeyProvider,
} from '@docket/identity-access/passkey';
import type { PasskeySummary } from '@docket/identity-access/passkey-management-contract';
import {
  Cloud,
  CloudSync,
  Computer,
  Fingerprint,
  Key,
  PasswordDots,
  PhonePasskey,
  Usb,
  type LucideIcon,
} from '@docket/ui/icons';

/** The icon, label, and MD3 tone for one passkey row. */
export interface PasskeyPresentation {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly tone: string;
}

type Look = Omit<PasskeyPresentation, 'label'>;

/** The icon and tone for each authenticator kind; the label comes from the shared vocabulary. */
const KIND_LOOKS: Record<PasskeyAuthenticatorKind, Look> = {
  synced: { icon: CloudSync, tone: 'bg-primary-container text-on-primary-container' },
  device: { icon: Fingerprint, tone: 'bg-secondary-container text-on-secondary-container' },
  'security-key': { icon: Usb, tone: 'bg-secondary-container text-on-secondary-container' },
  'nearby-device': {
    icon: PhonePasskey,
    tone: 'bg-secondary-container text-on-secondary-container',
  },
  unknown: { icon: Key, tone: 'bg-surface-container-high text-on-surface-variant' },
};

/** One quiet tone for every provider badge, so the icon tells them apart. */
const PROVIDER_TONE = 'bg-primary-container text-on-primary-container';

/** The icon and tone for each provider Docket can identify. */
const PROVIDER_LOOKS: Record<Exclude<PasskeyProvider, 'unknown'>, Look> = {
  'google-password-manager': { icon: PasswordDots, tone: PROVIDER_TONE },
  'icloud-keychain': { icon: Cloud, tone: PROVIDER_TONE },
  'windows-hello': { icon: Computer, tone: PROVIDER_TONE },
  'security-key': { icon: Usb, tone: PROVIDER_TONE },
  'password-manager': { icon: Key, tone: PROVIDER_TONE },
};

/**
 * Present one passkey: by provider when known, else by authenticator kind. The label is the
 * provider's name unless the passkey is already called that, in which case the kind says more.
 *
 * @param record - The passkey summary from `/v1/me/passkeys`.
 * @returns The row's icon, supporting label, and tone.
 */
export function passkeyPresentation(record: PasskeySummary): PasskeyPresentation {
  const kind = passkeyAuthenticatorKind(record);
  const kindLabel = passkeyAuthenticatorKindLabel(kind);
  if (record.provider === 'unknown') return { ...KIND_LOOKS[kind], label: kindLabel };
  const providerName = passkeyProviderLabel(record.provider);
  const label = providerName && providerName !== record.name?.trim() ? providerName : kindLabel;
  return { ...PROVIDER_LOOKS[record.provider], label };
}
