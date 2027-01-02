/** Role-based replyable sender directory and no-reply address guard. */
import { realEnvValue } from '@docket/env';

import { parseAddress } from './inbound';

/** Named sender identities for transactional email. */
export type MailSenderRole = 'default' | 'support' | 'security';

/** Resolved, replyable sender addresses keyed by {@link MailSenderRole}. */
export interface MailSenderDirectory {
  /** General product mail such as sign-in codes, invitations, and daily digests. */
  readonly default: string;
  /** Account-lifecycle and data-export mail routed to human support. */
  readonly support: string;
  /** High-priority account security notices routed to the security inbox. */
  readonly security: string;
}

/** Optional environment slice configuring role-based sender addresses. */
export interface MailSenderEnv {
  /** Default sender address (`MAIL_FROM`), e.g. `Docket <hello@clearthedocket.com>`. */
  readonly MAIL_FROM?: string | undefined;
  /** Support sender address (`MAIL_SUPPORT_FROM`). Falls back to `MAIL_FROM`. */
  readonly MAIL_SUPPORT_FROM?: string | undefined;
  /** Security sender address (`MAIL_SECURITY_FROM`). Falls back to `MAIL_FROM`. */
  readonly MAIL_SECURITY_FROM?: string | undefined;
}

const NO_REPLY_LOCAL_PART =
  /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon)(?:\+.*)?$/i;

/**
 * Return true when an email address uses an unattended no-reply or daemon local part.
 *
 * @param value - Bare email address or `"Display Name <address>"`.
 */
export function isNoReplyAddress(value: string): boolean {
  const { address } = parseAddress(value);
  const atIndex = address.lastIndexOf('@');
  if (atIndex <= 0) return false;
  const localPart = address.slice(0, atIndex);
  return NO_REPLY_LOCAL_PART.test(localPart);
}

/**
 * Verify a configured sender address is non-empty and accepts human replies.
 *
 * @param value - Candidate sender header value.
 * @param label - Environment variable or setting name reported on failure.
 * @returns The trimmed sender string.
 * @throws {Error} When the address is empty or uses a no-reply local part.
 */
export function assertReplyableSender(value: string, label = 'MAIL_FROM'): string {
  const trimmed = value.trim();
  const { address } = parseAddress(trimmed);
  if (!address.includes('@')) {
    throw new Error(`Invalid sender address in ${label}: expected a valid email address.`);
  }
  if (isNoReplyAddress(trimmed)) {
    throw new Error(
      `Sender address in ${label} must accept replies (found "${address}"). Use a real routed mailbox such as hello@clearthedocket.com.`,
    );
  }
  return trimmed;
}

/**
 * Resolve and validate the transactional sender directory from environment variables.
 *
 * @param env - Mail sender environment values.
 * @returns The resolved directory, or `null` when `MAIL_FROM` is absent/placeholder.
 * @throws {Error} When any configured sender is invalid or uses a no-reply address.
 */
export function resolveMailSenders(env: MailSenderEnv): MailSenderDirectory | null {
  const defaultRaw = realEnvValue(env.MAIL_FROM);
  if (!defaultRaw) return null;
  const defaultSender = assertReplyableSender(defaultRaw, 'MAIL_FROM');
  const supportRaw = realEnvValue(env.MAIL_SUPPORT_FROM);
  const securityRaw = realEnvValue(env.MAIL_SECURITY_FROM);
  return {
    default: defaultSender,
    support: supportRaw ? assertReplyableSender(supportRaw, 'MAIL_SUPPORT_FROM') : defaultSender,
    security: securityRaw
      ? assertReplyableSender(securityRaw, 'MAIL_SECURITY_FROM')
      : defaultSender,
  };
}

/**
 * Look up the sender string for a role from either a directory or a single fallback sender.
 *
 * @param senders - Single sender header or role directory.
 * @param role - Desired sender role; defaults to `'default'`.
 */
export function senderForRole(
  senders: MailSenderDirectory | string,
  role: MailSenderRole = 'default',
): string {
  if (typeof senders === 'string') return senders;
  return senders[role];
}
