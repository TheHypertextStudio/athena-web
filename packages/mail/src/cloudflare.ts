/** Transactional mail through Cloudflare Email Service, sent by the Worker that runs the API container. */
import { isUndeliverableAddress } from './deliverable';
import { defaultHttpClient, type HttpClient } from './http';
import { parseAddress } from './inbound';
import type { Mailer, OutboundMessage, SentMessage } from './index';
import { MailSendError } from './send-error';
import { senderForRole, type MailSenderDirectory } from './senders';

/**
 * Where the API container posts its mail.
 *
 * @remarks
 * The name exists only inside the container. Cloudflare hands requests for it to the `DocketMail`
 * entrypoint in `apps/api/cloudflare/worker.mjs`, which must use the same host. The request never
 * reaches a network, so it needs neither TLS nor a key.
 */
export const CLOUDFLARE_MAIL_ENDPOINT = 'http://mail.docket.internal/send';

/** An address as Cloudflare's Workers binding takes it. */
interface CloudflareAddress {
  readonly email: string;
  readonly name?: string;
}

/** Split `"Name <address>"` into the parts Cloudflare asks for. */
function toCloudflareAddress(value: string): CloudflareAddress {
  const { name, address } = parseAddress(value);
  return name === null ? { email: address } : { email: address, name };
}

/** Read the provider's message id from an accepted response, or `null` when it has none. */
function acceptedId(result: unknown): string | null {
  if (typeof result !== 'object' || result === null || !('id' in result)) return null;
  return typeof result.id === 'string' ? result.id : null;
}

/**
 * Sends each message through the Worker's Cloudflare email binding.
 *
 * @remarks
 * Cloudflare has no deduplication key, so {@link OutboundMessage.idempotencyKey} is not sent. A
 * caller that repeats a send whose answer was lost can deliver the message twice.
 */
export class CloudflareMailer implements Mailer {
  private readonly senders: MailSenderDirectory | string;
  private readonly http: HttpClient;

  /**
   * @param senders - Single sender or role-based directory; every domain must be onboarded for sending.
   * @param http - HTTP transport (defaults to the platform `fetch`).
   */
  constructor(senders: MailSenderDirectory | string, http: HttpClient = defaultHttpClient) {
    this.senders = senders;
    this.http = http;
  }

  /**
   * {@inheritDoc Mailer.send}
   *
   * @returns The accepted message, or undefined when the address can never be delivered.
   * @throws {MailSendError} When Cloudflare refuses the message.
   */
  async send(message: OutboundMessage): Promise<SentMessage | undefined> {
    if (isUndeliverableAddress(message.to)) return undefined;
    const { senderRole, ...wireMessage } = message;
    const res = await this.http(CLOUDFLARE_MAIL_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: toCloudflareAddress(wireMessage.from ?? senderForRole(this.senders, senderRole)),
        to: wireMessage.to,
        subject: wireMessage.subject,
        html: wireMessage.html,
        text: wireMessage.text,
        headers: wireMessage.headers,
        ...(wireMessage.replyTo === undefined
          ? {}
          : { replyTo: toCloudflareAddress(wireMessage.replyTo) }),
        attachments: wireMessage.attachments?.map((file) => ({
          filename: file.filename,
          content: file.content,
          type: file.content_type,
          disposition: 'attachment',
        })),
      }),
    });
    if (!res.ok) throw new MailSendError(res.status);
    const id = acceptedId(await res.json());
    if (id === null) throw new Error('CloudflareMailer accepted response missing message id');
    return { ...message, id, sentAt: new Date().toISOString() };
  }
}
