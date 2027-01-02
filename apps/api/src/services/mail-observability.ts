/**
 * `@docket/api` — records transactional email delivery outcomes for the Studio status board.
 *
 * @remarks
 * Every non-local mailer wraps its transport in {@link observeMailer} so failed verification codes,
 * workspace invitations, security notices, and digests appear on `admin.clearthedocket.com/status`
 * without storing recipient addresses, subjects, or provider error text.
 */
import { db, serviceProbe } from '@docket/db';
import { MailSendError, type Mailer, type OutboundMessage } from '@docket/mail';

/** Service key stored in `service_probe` for outbound transactional email attempts. */
export const TRANSACTIONAL_EMAIL_PROBE_KEY = 'email_send';

/** Closed, application-owned outcome recorded for one outbound transactional email attempt. */
export interface MailAttemptOutcome {
  /** Whether the mail transport accepted the message (`up`) or failed (`down`). */
  readonly outcome: 'up' | 'down';
  /** Elapsed wall-clock time for the transport call in milliseconds. */
  readonly latencyMs: number;
  /** HTTP status returned by the mail transport, or `null` for network/timeout failures. */
  readonly statusCode: number | null;
  /** Closed failure reason code, or `null` when the transport accepted the send. */
  readonly reason: 'bad_status' | 'unreachable' | null;
}

/** Sink that persists one {@link MailAttemptOutcome} without affecting email delivery. */
export type MailAttemptRecorder = (attempt: MailAttemptOutcome) => Promise<void>;

/**
 * Persist one transactional email attempt into `service_probe`.
 *
 * @remarks
 * Swallows database errors so an observability outage never turns a successful email send into a
 * failed request or masks the original mail transport error.
 *
 * @param attempt - Closed outcome facts for the send attempt.
 */
export async function recordTransactionalEmailAttempt(attempt: MailAttemptOutcome): Promise<void> {
  try {
    await db.insert(serviceProbe).values({
      serviceKey: TRANSACTIONAL_EMAIL_PROBE_KEY,
      outcome: attempt.outcome,
      latencyMs: attempt.latencyMs,
      statusCode: attempt.statusCode,
      reason: attempt.reason,
    });
  } catch (error) {
    console.error('Failed to record transactional email probe:', error);
  }
}

/**
 * Wrap a {@link Mailer} so every real send records its outcome for Studio diagnostics.
 *
 * @remarks
 * Messages skipped as undeliverable (RFC 2606 test domains returning `undefined`) write no row,
 * because no transport call happened. Failure reasons stay strictly inside the closed
 * `ProbeReasonDto` vocabulary so provider text never reaches the operator console.
 *
 * @param inner - Underlying mail transport.
 * @param record - Outcome recorder; defaults to {@link recordTransactionalEmailAttempt}.
 * @returns a {@link Mailer} that preserves receipts and rethrows original transport errors.
 */
export function observeMailer(
  inner: Mailer,
  record: MailAttemptRecorder = recordTransactionalEmailAttempt,
): Mailer {
  return {
    async send(message: OutboundMessage) {
      const started = Date.now();
      try {
        const sent = await inner.send(message);
        if (sent !== undefined) {
          await safeRecord(record, {
            outcome: 'up',
            latencyMs: Date.now() - started,
            statusCode: 200,
            reason: null,
          });
        }
        return sent;
      } catch (error) {
        const failure = classifyFailure(error);
        await safeRecord(record, {
          outcome: 'down',
          latencyMs: Date.now() - started,
          statusCode: failure.statusCode,
          reason: failure.reason,
        });
        throw error;
      }
    },
  };
}

function classifyFailure(error: unknown): {
  readonly statusCode: number | null;
  readonly reason: 'bad_status' | 'unreachable';
} {
  if (error instanceof MailSendError) {
    return { statusCode: error.status, reason: 'bad_status' };
  }
  return { statusCode: null, reason: 'unreachable' };
}

async function safeRecord(record: MailAttemptRecorder, attempt: MailAttemptOutcome): Promise<void> {
  try {
    await record(attempt);
  } catch (error) {
    console.error('Failed to record transactional email probe:', error);
  }
}
