/** Which transport carries Athena's outgoing mail. */
import { buildAthenaMailerFromEnv, type Mailer } from '@docket/mail';

import { getContainer } from '../../container';
import { env } from '../../env';

/**
 * The mailer for mail sent from a person's Athena address.
 *
 * @returns the transport for one outgoing Athena message.
 */
export function athenaMailer(): Mailer {
  return buildAthenaMailerFromEnv(env, getContainer().mailer);
}
