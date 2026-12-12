import { describe, expect, it } from 'vitest';

import {
  passkeyAuthenticatorKind,
  passkeyAuthenticatorKindLabel,
  type PasskeyAuthenticatorFacts,
  type PasskeyAuthenticatorKind,
  passkeyProvider,
  passkeyProviderLabel,
  type PasskeyProvider,
  type PasskeyProviderFacts,
} from '../src/passkey';

describe('passkey authenticator presentation', () => {
  it.each<[PasskeyAuthenticatorFacts, PasskeyAuthenticatorKind]>([
    [{ transports: 'usb' }, 'security-key'],
    [{ transports: ['nfc'] }, 'security-key'],
    [{ transports: 'ble' }, 'security-key'],
    [{ transports: 'usb, internal' }, 'device'],
    [{ deviceType: 'multiDevice' }, 'synced'],
    [{ backedUp: true }, 'synced'],
    [{ transports: ' internal, ' }, 'device'],
    [{ transports: ['hybrid'] }, 'nearby-device'],
    [{ transports: null }, 'unknown'],
    [{}, 'unknown'],
  ])('classifies %# from stored WebAuthn facts', (facts, expected) => {
    expect(passkeyAuthenticatorKind(facts)).toBe(expected);
  });

  it.each<[PasskeyAuthenticatorKind, string]>([
    ['synced', 'Synced passkey'],
    ['device', 'Device passkey'],
    ['security-key', 'Security key'],
    ['nearby-device', 'Nearby-device passkey'],
    ['unknown', 'Passkey'],
  ])('labels %s as %s', (kind, label) => {
    expect(passkeyAuthenticatorKindLabel(kind)).toBe(label);
  });
});

describe('passkeyProvider', () => {
  it.each<[PasskeyProviderFacts, PasskeyProvider]>([
    [{ authenticatorName: 'Google Password Manager' }, 'google-password-manager'],
    [{ authenticatorName: 'iCloud Keychain (Managed)' }, 'icloud-keychain'],
    [{ authenticatorName: 'Apple Passwords' }, 'icloud-keychain'],
    [{ authenticatorName: 'Windows Hello' }, 'windows-hello'],
    [{ authenticatorName: 'YubiKey 5 Series with NFC' }, 'security-key'],
    [{ authenticatorName: 'Google Titan Security Key v2' }, 'security-key'],
    [{ authenticatorName: '1Password' }, 'password-manager'],
    [{ transports: ['usb'] }, 'security-key'],
    [{ backedUp: true, platform: 'apple' }, 'icloud-keychain'],
    [{ backedUp: true, platform: 'android' }, 'google-password-manager'],
    [{ transports: ['internal'], platform: 'windows' }, 'windows-hello'],
    [{ backedUp: true, platform: 'windows' }, 'unknown'],
    [{ authenticatorName: '  ', transports: ['hybrid'] }, 'unknown'],
  ])('classifies %j as %s', (facts, provider) => {
    expect(passkeyProvider(facts)).toBe(provider);
  });

  it.each<[PasskeyProvider, string | undefined]>([
    ['google-password-manager', 'Google Password Manager'],
    ['icloud-keychain', 'iCloud Keychain'],
    ['windows-hello', 'Windows Hello'],
    ['security-key', 'Security key'],
    ['password-manager', undefined],
    ['unknown', undefined],
  ])('names %s', (provider, label) => {
    expect(passkeyProviderLabel(provider)).toBe(label);
  });
});
