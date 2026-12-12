/**
 * Undeliverable addresses: accounts without an email carry an address under the reserved
 * `.invalid` domain, and neither real transport may try to send to it.
 */
import { describe, expect, it, vi } from 'vitest';

import { isUndeliverableAddress } from '../../src/deliverable';
import { RealMailer, SmtpMailer } from '../../src/smtp';

const NO_EMAIL = 'did-plc-abc@atproto.invalid';

describe('isUndeliverableAddress', () => {
  it('recognises the reserved .invalid domain and its subdomains', () => {
    expect(isUndeliverableAddress(NO_EMAIL)).toBe(true);
    expect(isUndeliverableAddress('someone@INVALID')).toBe(true);
    expect(isUndeliverableAddress('someone@host.invalid.')).toBe(true);
  });

  it('leaves ordinary and malformed addresses alone', () => {
    expect(isUndeliverableAddress('ada@docket.test')).toBe(false);
    expect(isUndeliverableAddress('someone@invalid.example')).toBe(false);
    expect(isUndeliverableAddress('not-an-address')).toBe(false);
  });
});

describe('real transports', () => {
  const message = { to: NO_EMAIL, subject: 'Hi', html: '<p>Hi</p>' };

  it('RealMailer skips an undeliverable recipient without calling the provider', async () => {
    const http = vi.fn();
    const mailer = new RealMailer(
      { endpoint: 'https://mail.test/send', apiKey: 'k', from: 'a@b.test' },
      http,
    );
    await expect(mailer.send(message)).resolves.toBeUndefined();
    expect(http).not.toHaveBeenCalled();
  });

  it('SmtpMailer skips an undeliverable recipient without opening a send', async () => {
    const sendMail = vi.fn();
    const mailer = new SmtpMailer(
      { host: 'smtp.test', port: 25, secure: false, from: 'a@b.test' },
      () => ({ sendMail }),
    );
    await expect(mailer.send(message)).resolves.toBeUndefined();
    expect(sendMail).not.toHaveBeenCalled();
  });
});
