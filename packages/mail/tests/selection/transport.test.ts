import { describe, expect, it } from 'vitest';

import { CaptureMailer } from '../../src/capture';
import { CloudflareMailer } from '../../src/cloudflare';
import { RealMailer, SmtpMailer } from '../../src/smtp';
import { buildAthenaMailerFromEnv, buildMailerFromEnv } from '../../src/transport';

describe('buildMailerFromEnv', () => {
  it('always captures in test mode', () => {
    expect(
      buildMailerFromEnv({
        APP_MODE: 'test',
        RESEND_API_KEY: 're_test_key',
        MAIL_FROM: 'Docket <test@example.com>',
      }),
    ).toBeInstanceOf(CaptureMailer);
  });

  it('uses Mailpit-compatible SMTP only when configured locally', () => {
    expect(
      buildMailerFromEnv({
        APP_MODE: 'local',
        SMTP_HOST: 'localhost',
        SMTP_PORT: '1025',
        MAIL_FROM: 'Docket <dev@docket.localhost>',
      }),
    ).toBeInstanceOf(SmtpMailer);
    expect(buildMailerFromEnv({ APP_MODE: 'local' })).toBeInstanceOf(CaptureMailer);
  });

  it('uses the Resend HTTPS adapter in production', () => {
    expect(
      buildMailerFromEnv({
        APP_MODE: 'production',
        RESEND_API_KEY: 're_production_key',
        MAIL_FROM: 'Docket <hello@example.com>',
      }),
    ).toBeInstanceOf(RealMailer);
  });

  it('uses Cloudflare in production when there is no Resend key', () => {
    expect(
      buildMailerFromEnv({
        APP_MODE: 'production',
        MAIL_FROM: 'Docket <hello@example.com>',
        MAIL_SUPPORT_FROM: 'Docket Support <support@example.com>',
        MAIL_SECURITY_FROM: 'Docket Security <security@example.com>',
      }),
    ).toBeInstanceOf(CloudflareMailer);
  });

  it('rejects no-reply sender addresses in production and local SMTP', () => {
    expect(() =>
      buildMailerFromEnv({ APP_MODE: 'production', MAIL_FROM: 'Docket <no-reply@example.com>' }),
    ).toThrow(/accept replies/i);
    expect(() =>
      buildMailerFromEnv({
        APP_MODE: 'local',
        SMTP_HOST: 'localhost',
        MAIL_FROM: 'Docket <noreply@example.com>',
      }),
    ).toThrow(/accept replies/i);
  });

  it('needs a sender in production and does not fall back to SMTP', () => {
    expect(() =>
      buildMailerFromEnv({
        APP_MODE: 'production',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PASS: 'secret',
      }),
    ).toThrow(/MAIL_FROM/);
  });
});

describe('buildAthenaMailerFromEnv', () => {
  const fallback = new CaptureMailer();

  it('returns RealMailer only outside local/test with a key and sender', () => {
    expect(
      buildAthenaMailerFromEnv(
        {
          APP_MODE: 'production',
          ATHENA_MAIL_SEND_API_KEY: 're_athena_key',
          MAIL_FROM: 'Docket <hello@clearthedocket.com>',
        },
        fallback,
      ),
    ).toBeInstanceOf(RealMailer);
    expect(
      buildAthenaMailerFromEnv(
        {
          APP_MODE: 'test',
          ATHENA_MAIL_SEND_API_KEY: 're_athena_key',
          MAIL_FROM: 'Docket <hello@clearthedocket.com>',
        },
        fallback,
      ),
    ).toBe(fallback);
    expect(
      buildAthenaMailerFromEnv(
        { APP_MODE: 'production', MAIL_FROM: 'Docket <hello@clearthedocket.com>' },
        fallback,
      ),
    ).toBe(fallback);
  });
});
