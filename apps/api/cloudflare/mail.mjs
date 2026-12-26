import { WorkerEntrypoint } from 'cloudflare:workers';

/**
 * The host the container posts its mail to. It matches CLOUDFLARE_MAIL_ENDPOINT in packages/mail/src/cloudflare.ts and
 * exists only inside the container.
 */
export const MAIL_HOST = 'mail.docket.internal';

/** Cloudflare refusals that can succeed on a later try, as the HTTP status that says so. */
const RETRYABLE_STATUS = new Map([
  ['E_RATE_LIMIT_EXCEEDED', 429],
  ['E_DAILY_LIMIT_EXCEEDED', 429],
  ['E_EMAIL_SENDING_NOT_READY', 503],
  ['E_INTERNAL_SERVER_ERROR', 503],
]);

/**
 * Sends the container's mail through Cloudflare Email Service. Only the container's outbound requests reach it: it has
 * no route, and the Worker's public handler never calls it.
 */
export class DocketMail extends WorkerEntrypoint {
  async fetch(request) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    let message;
    try {
      message = await request.json();
    } catch {
      return new Response(null, { status: 400 });
    }
    try {
      const { messageId } = await this.env.DOCKET_EMAIL.send(message);
      return Response.json({ id: messageId });
    } catch (error) {
      // The error text can hold the recipient's address, so only its code is logged.
      const code = typeof error?.code === 'string' ? error.code : 'E_UNKNOWN';
      console.error('Cloudflare did not accept an email', code);
      return new Response(null, { status: RETRYABLE_STATUS.get(code) ?? 422 });
    }
  }
}
