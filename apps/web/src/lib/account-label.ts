/**
 * `web` — the words that name a signed-in account in places that show "who you are", such as the
 * OAuth consent screen.
 */
import { realEmail } from '@docket/identity-access/account-contract';

/** The session fields {@link accountLabel} reads. */
export interface LabelledSessionUser {
  readonly email: string;
  readonly name: string;
}

/** A session that may carry a user. */
export interface LabelledSession {
  readonly user: LabelledSessionUser;
}

/**
 * What names the account: its email, or its name when it was created without one (an ATProto
 * account signs up with no email and holds a hidden `.invalid` address until one is added).
 *
 * @returns `null` while there is no session.
 */
export function accountLabel(session: LabelledSession | null | undefined): string | null {
  if (!session) return null;
  return realEmail(session.user.email) ?? session.user.name;
}
