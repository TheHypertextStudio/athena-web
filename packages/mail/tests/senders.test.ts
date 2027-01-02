import { describe, expect, it } from 'vitest';

import {
  assertReplyableSender,
  isNoReplyAddress,
  resolveMailSenders,
  senderForRole,
} from '../src/senders';

describe('isNoReplyAddress', () => {
  it.each([
    'no-reply@clearthedocket.com',
    'noreply@clearthedocket.com',
    'Docket <No-Reply@clearthedocket.com>',
    'no_reply+alerts@example.com',
    'no.reply@example.com',
    'do-not-reply@example.com',
    'donotreply@example.com',
    'MAILER-DAEMON@example.com',
  ])('flags %s as non-replyable', (value) => {
    expect(isNoReplyAddress(value)).toBe(true);
  });

  it.each([
    'Docket <hello@clearthedocket.com>',
    'Docket Support <support@clearthedocket.com>',
    'Docket Security <security@clearthedocket.com>',
    'contact@clearthedocket.com',
    'not-a-valid-address',
  ])('allows %s', (value) => {
    expect(isNoReplyAddress(value)).toBe(false);
  });
});

describe('assertReplyableSender', () => {
  it('returns trimmed real senders unchanged', () => {
    expect(assertReplyableSender('  Docket <hello@clearthedocket.com>  ')).toBe(
      'Docket <hello@clearthedocket.com>',
    );
  });

  it('rejects empty or invalid sender values', () => {
    expect(() => assertReplyableSender('   ', 'MAIL_FROM')).toThrow(/Invalid sender address/);
    expect(() => assertReplyableSender('not-an-email', 'MAIL_SUPPORT_FROM')).toThrow(
      /MAIL_SUPPORT_FROM/,
    );
  });

  it('rejects no-reply sender addresses with the variable name', () => {
    expect(() =>
      assertReplyableSender('Docket <no-reply@clearthedocket.com>', 'MAIL_FROM'),
    ).toThrow(/MAIL_FROM.*accept replies/i);
    expect(() => assertReplyableSender('noreply@clearthedocket.com', 'MAIL_SECURITY_FROM')).toThrow(
      /MAIL_SECURITY_FROM.*accept replies/i,
    );
  });
});

describe('resolveMailSenders', () => {
  it('returns null when MAIL_FROM is missing or a placeholder', () => {
    expect(resolveMailSenders({})).toBeNull();
    expect(resolveMailSenders({ MAIL_FROM: 'placeholder' })).toBeNull();
  });

  it('falls back support and security senders to MAIL_FROM when unset', () => {
    expect(resolveMailSenders({ MAIL_FROM: 'Docket <hello@clearthedocket.com>' })).toEqual({
      default: 'Docket <hello@clearthedocket.com>',
      support: 'Docket <hello@clearthedocket.com>',
      security: 'Docket <hello@clearthedocket.com>',
    });
  });

  it('resolves all three role-specific senders when provided', () => {
    expect(
      resolveMailSenders({
        MAIL_FROM: 'Docket <hello@clearthedocket.com>',
        MAIL_SUPPORT_FROM: 'Docket Support <support@clearthedocket.com>',
        MAIL_SECURITY_FROM: 'Docket Security <security@clearthedocket.com>',
      }),
    ).toEqual({
      default: 'Docket <hello@clearthedocket.com>',
      support: 'Docket Support <support@clearthedocket.com>',
      security: 'Docket Security <security@clearthedocket.com>',
    });
  });

  it('rejects a no-reply address in any role', () => {
    expect(() =>
      resolveMailSenders({
        MAIL_FROM: 'Docket <hello@clearthedocket.com>',
        MAIL_SUPPORT_FROM: 'Docket <no-reply@clearthedocket.com>',
      }),
    ).toThrow(/MAIL_SUPPORT_FROM/);
    expect(() =>
      resolveMailSenders({
        MAIL_FROM: 'Docket <hello@clearthedocket.com>',
        MAIL_SECURITY_FROM: 'Docket <noreply@clearthedocket.com>',
      }),
    ).toThrow(/MAIL_SECURITY_FROM/);
  });
});

describe('senderForRole', () => {
  it('supports both a single sender string and a role directory', () => {
    expect(senderForRole('Docket <hello@example.com>', 'security')).toBe(
      'Docket <hello@example.com>',
    );
    const directory = {
      default: 'Docket <hello@example.com>',
      support: 'Docket Support <support@example.com>',
      security: 'Docket Security <security@example.com>',
    };
    expect(senderForRole(directory)).toBe(directory.default);
    expect(senderForRole(directory, 'support')).toBe(directory.support);
    expect(senderForRole(directory, 'security')).toBe(directory.security);
  });
});
