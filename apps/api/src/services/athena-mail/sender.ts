/** Which transport carries Athena's outgoing mail. */
import { realEnvValue } from '@docket/env';
import { type Mailer, RealMailer, RESEND_EMAIL_ENDPOINT } from '@docket/mail';

import { getContainer } from '../../container';
import { env } from '../../env';

/**
 * The mailer for mail sent from a person's Athena address.
 *
 * @remarks
 * Athena writes from `mail.clearthedocket.com`, which only Resend may send from, while account mail
 * goes through Cloudflare Email Service, which refuses every other sender. A deployed API with
 * `ATHENA_MAIL_SEND_API_KEY` therefore sends Athena's mail through Resend and leaves account mail
 * alone. Without that key, and in local and test runs, Athena uses the account mailer.
 *
 * @returns the transport for one outgoing Athena message.
 */
export function athenaMailer(): Mailer {
  const apiKey = realEnvValue(env.ATHENA_MAIL_SEND_API_KEY);
  const from = realEnvValue(env.MAIL_FROM);
  if (!apiKey || !from || env.APP_MODE === 'local' || env.APP_MODE === 'test') {
    return getContainer().mailer;
  }
  return new RealMailer({ endpoint: RESEND_EMAIL_ENDPOINT, apiKey, from });
}
