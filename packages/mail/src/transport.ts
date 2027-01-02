/** Environment-driven transactional and Athena mail transport selection. */
import { realEnvValue } from '@docket/env';

import { CaptureMailer } from './capture';
import { CloudflareMailer } from './cloudflare';
import type { Mailer } from './index';
import { resolveMailSenders } from './senders';
import { RealMailer, RESEND_EMAIL_ENDPOINT, SmtpMailer, smtpConfigFromEnv } from './smtp';
import type { SmtpEnv } from './smtp';

/** Runtime values used to select Docket's transactional mail transport. */
export interface MailerEnv extends SmtpEnv {
  /** Runtime mode. Tests always capture messages in memory. */
  readonly APP_MODE: 'local' | 'test' | 'staging' | 'production';
  /** Resend API key. Production sends through Cloudflare when there is none. */
  readonly RESEND_API_KEY?: string;
}

/** Runtime values used to select Athena's dedicated outgoing mail transport. */
export interface AthenaMailerEnv {
  /** Runtime mode. Local and test runs reuse the account mailer. */
  readonly APP_MODE: 'local' | 'test' | 'staging' | 'production';
  /** Dedicated Resend key used only for Athena's outgoing mail on `mail.clearthedocket.com`. */
  readonly ATHENA_MAIL_SEND_API_KEY?: string | undefined;
  /** Account/default sender fallback (`MAIL_FROM`). */
  readonly MAIL_FROM?: string | undefined;
}

/**
 * Build the transactional mail transport for a runtime environment.
 *
 * @remarks
 * Tests always use the deterministic capture adapter. Local development uses Mailpit when
 * `SMTP_HOST` and `MAIL_FROM` are configured, otherwise it captures in memory. Staging and
 * production require a real, replyable `MAIL_FROM` (rejecting `no-reply@` and similar addresses),
 * optionally pair it with `MAIL_SUPPORT_FROM` and `MAIL_SECURITY_FROM`, send through Resend when
 * `RESEND_API_KEY` is set or Cloudflare Email Service otherwise, and never fall back to SMTP.
 *
 * @param env - Mail-related runtime environment values.
 * @returns The selected mail transport.
 * @throws {Error} When production is missing `MAIL_FROM` or any configured sender is no-reply.
 */
export function buildMailerFromEnv(env: MailerEnv): Mailer {
  if (env.APP_MODE === 'test') return new CaptureMailer();

  if (env.APP_MODE === 'local') {
    const smtpConfig = smtpConfigFromEnv(env);
    if (!smtpConfig) return new CaptureMailer();
    const senders = resolveMailSenders(env);
    return new SmtpMailer(senders ? { ...smtpConfig, senders } : smtpConfig);
  }

  const senders = resolveMailSenders(env);
  if (!senders) throw new Error('Missing required production mail config: MAIL_FROM');
  const apiKey = realEnvValue(env.RESEND_API_KEY);
  return apiKey
    ? new RealMailer({ endpoint: RESEND_EMAIL_ENDPOINT, apiKey, from: senders.default, senders })
    : new CloudflareMailer(senders);
}

/**
 * Build the transport that carries Athena's own outgoing mail.
 *
 * @remarks
 * Athena writes from `mail.clearthedocket.com`, which only Resend may send from, while account mail
 * stays on Cloudflare Email Service. A deployed API with `ATHENA_MAIL_SEND_API_KEY` sends Athena
 * mail through Resend without changing account mail. Local, test, and keyless environments reuse
 * `fallbackMailer`.
 */
export function buildAthenaMailerFromEnv(env: AthenaMailerEnv, fallbackMailer: Mailer): Mailer {
  const apiKey = realEnvValue(env.ATHENA_MAIL_SEND_API_KEY);
  const from = realEnvValue(env.MAIL_FROM);
  if (!apiKey || !from || env.APP_MODE === 'local' || env.APP_MODE === 'test') {
    return fallbackMailer;
  }
  return new RealMailer({ endpoint: RESEND_EMAIL_ENDPOINT, apiKey, from });
}
