import { afterEach, describe, expect, it, vi } from 'vitest';

import { signalPasskeyOutcome } from '../../src/app/(auth)/_lib/webauthn';

const signalCurrentUserDetails = vi.fn().mockResolvedValue(undefined);
const signalUnknownCredential = vi.fn().mockResolvedValue(undefined);

function stubSignalApi(): void {
  function PKC(): void {
    /* stub constructor */
  }
  PKC.signalCurrentUserDetails = signalCurrentUserDetails;
  PKC.signalUnknownCredential = signalUnknownCredential;
  vi.stubGlobal('PublicKeyCredential', PKC);
  vi.stubGlobal('navigator', { credentials: {} });
}

afterEach(() => {
  vi.unstubAllGlobals();
  signalCurrentUserDetails.mockClear();
  signalUnknownCredential.mockClear();
});

const webauthn = { response: { id: 'cred-1', response: { userHandle: 'handle-1' } } };
const signedIn = { data: { user: { email: 'ada@example.com', name: 'Ada' } }, webauthn };

describe('signalPasskeyOutcome', () => {
  it("refreshes the used passkey's details with the account's email and name", async () => {
    stubSignalApi();
    signalPasskeyOutcome(signedIn, 'docket.example');
    await vi.waitFor(() => {
      expect(signalCurrentUserDetails).toHaveBeenCalledWith({
        rpId: 'docket.example',
        userId: 'handle-1',
        name: 'ada@example.com',
        displayName: 'Ada',
      });
    });
    expect(signalUnknownCredential).not.toHaveBeenCalled();
  });

  it('prunes a passkey the server no longer holds', async () => {
    stubSignalApi();
    signalPasskeyOutcome(
      { error: { status: 400, code: 'PASSKEY_NOT_FOUND' }, webauthn },
      'docket.example',
    );
    await vi.waitFor(() => {
      expect(signalUnknownCredential).toHaveBeenCalledWith({
        rpId: 'docket.example',
        credentialId: 'cred-1',
      });
    });
    expect(signalCurrentUserDetails).not.toHaveBeenCalled();
  });

  it('does nothing for other failures, or without a handle, user, or relying-party id', async () => {
    stubSignalApi();
    signalPasskeyOutcome({ error: { status: 500 }, webauthn }, 'docket.example');
    signalPasskeyOutcome({ data: signedIn.data }, 'docket.example');
    signalPasskeyOutcome({ webauthn }, 'docket.example');
    signalPasskeyOutcome(signedIn, null);
    await Promise.resolve();
    expect(signalCurrentUserDetails).not.toHaveBeenCalled();
    expect(signalUnknownCredential).not.toHaveBeenCalled();
  });
});
