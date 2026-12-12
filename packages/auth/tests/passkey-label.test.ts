import { describe, expect, it } from 'vitest';

import {
  authenticatorName,
  derivePasskeyLabel,
  identifyPasskeyProvider,
} from '../src/passkey-label';

describe('derivePasskeyLabel', () => {
  it('uses the authenticator catalog when WebAuthn provides a known AAGUID', () => {
    expect(
      derivePasskeyLabel({
        aaguid: 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd',
        userAgent: 'custom-client',
      }),
    ).toBe('Apple Passwords');
  });

  it('uses the browser and operating system when the authenticator is unknown', () => {
    expect(
      derivePasskeyLabel({
        aaguid: '00000000-0000-0000-0000-000000000000',
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      }),
    ).toBe('Chrome on macOS');
  });

  it('keeps a browser-only fallback useful', () => {
    expect(
      derivePasskeyLabel({
        userAgent: 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36',
      }),
    ).toBe('Chrome');
  });

  it('keeps an operating-system-only fallback useful', () => {
    expect(
      derivePasskeyLabel({
        userAgent: 'Macintosh; Intel Mac OS X 10_15_7',
      }),
    ).toBe('macOS');
  });

  it.each([undefined, null, '', ' ', 'custom-client'])(
    'falls back to the authenticator kind when the User-Agent is %j',
    (userAgent) => {
      expect(
        derivePasskeyLabel({
          userAgent,
          transports: ['usb'],
        }),
      ).toBe('Security key');
    },
  );
});

const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
  'Version/18.1 Safari/605.1.15';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0 Mobile Safari/537.36';
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0 Safari/537.36 Edg/131.0';

describe('passkey provider detection', () => {
  it('names hardware keys by model from the community AAGUID list', () => {
    expect(derivePasskeyLabel({ aaguid: 'C5EF55FF-AD9A-4B9F-B580-ADEBAFE026D0 ' })).toBe(
      'YubiKey 5 Series with Lightning',
    );
    expect(identifyPasskeyProvider({ aaguid: 'c5ef55ff-ad9a-4b9f-b580-adebafe026d0' })).toBe(
      'security-key',
    );
  });

  it.each([
    ['ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4', 'Google Password Manager', 'google-password-manager'],
    ['08987058-cadc-4b81-b6e1-30de50dcbe96', 'Windows Hello', 'windows-hello'],
    ['bada5566-a7aa-401f-bd96-45619a55120d', '1Password', 'password-manager'],
  ])('names %s as %s', (aaguid, name, provider) => {
    expect(derivePasskeyLabel({ aaguid })).toBe(name);
    expect(identifyPasskeyProvider({ aaguid })).toBe(provider);
  });

  it('infers the platform provider when the AAGUID is all zeros', () => {
    const zero = '00000000-0000-0000-0000-000000000000';
    expect(derivePasskeyLabel({ aaguid: zero, backedUp: true, userAgent: MAC_SAFARI })).toBe(
      'iCloud Keychain',
    );
    expect(derivePasskeyLabel({ aaguid: zero, backedUp: true, userAgent: ANDROID_CHROME })).toBe(
      'Google Password Manager',
    );
    expect(
      derivePasskeyLabel({ aaguid: zero, transports: ['internal'], userAgent: WINDOWS_EDGE }),
    ).toBe('Windows Hello');
    expect(derivePasskeyLabel({ aaguid: zero, transports: ['nfc'], userAgent: MAC_SAFARI })).toBe(
      'Security key',
    );
  });

  it('reads an untouched provider default back from a stored row', () => {
    const zero = '00000000-0000-0000-0000-000000000000';
    expect(
      identifyPasskeyProvider({ aaguid: zero, backedUp: true, storedName: 'iCloud Keychain' }),
    ).toBe('icloud-keychain');
    expect(identifyPasskeyProvider({ aaguid: zero, backedUp: true, storedName: 'My Mac' })).toBe(
      'unknown',
    );
  });

  it('knows nothing about missing or all-zero AAGUIDs', () => {
    expect(authenticatorName(undefined)).toBeUndefined();
    expect(authenticatorName('00000000-0000-0000-0000-000000000000')).toBeUndefined();
    expect(authenticatorName('not-an-aaguid')).toBeUndefined();
  });
});
