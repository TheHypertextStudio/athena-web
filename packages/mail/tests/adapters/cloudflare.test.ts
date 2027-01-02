import { describe, expect, it, vi } from 'vitest';

import { CLOUDFLARE_MAIL_ENDPOINT, CloudflareMailer } from '../../src/cloudflare';
import type { HttpClient } from '../../src/http';

const FROM = 'Docket <hello@example.com>';
const SENDERS = {
  default: FROM,
  support: 'Docket Support <support@example.com>',
  security: 'Docket Security <security@example.com>',
};
const code = { to: 'new@person.dev', subject: 'Your code', html: '<p>123456</p>', text: '123456' };

/** An HTTP edge that answers `response` and keeps what it was asked to send. */
function edge(response: () => Response) {
  const http = vi.fn<HttpClient>(() => Promise.resolve(response()));
  const sent = (): unknown => JSON.parse(http.mock.calls[0]?.[1]?.body as string);
  return { http, sent };
}

describe('CloudflareMailer', () => {
  it('sends a sign-up code from the configured address and returns the message id', async () => {
    const { http, sent } = edge(() => Response.json({ id: 'msg_1' }));

    await expect(new CloudflareMailer(FROM, http).send(code)).resolves.toMatchObject({
      id: 'msg_1',
      to: code.to,
    });
    expect(http.mock.calls[0]?.[0]).toBe(CLOUDFLARE_MAIL_ENDPOINT);
    expect(sent()).toEqual({ ...code, from: { email: 'hello@example.com', name: 'Docket' } });
  });

  it('routes messages by senderRole when configured with a sender directory', async () => {
    const { http, sent } = edge(() => Response.json({ id: 'msg_sec' }));
    await new CloudflareMailer(SENDERS, http).send({ ...code, senderRole: 'security' });
    expect(sent()).toEqual({
      ...code,
      from: { email: 'security@example.com', name: 'Docket Security' },
    });
  });

  it('carries a reply address, thread headers and attachments in the form Cloudflare takes', async () => {
    const { http, sent } = edge(() => Response.json({ id: 'msg_2' }));

    await new CloudflareMailer(FROM, http).send({
      ...code,
      from: 'key@example.com',
      replyTo: 'Athena <reply@example.com>',
      headers: { 'In-Reply-To': '<a@b>' },
      attachments: [{ filename: 'notes.txt', content: 'aGk=', content_type: 'text/plain' }],
      idempotencyKey: 'once',
    });
    expect(sent()).toEqual({
      ...code,
      from: { email: 'key@example.com' },
      replyTo: { email: 'reply@example.com', name: 'Athena' },
      headers: { 'In-Reply-To': '<a@b>' },
      attachments: [
        { filename: 'notes.txt', content: 'aGk=', type: 'text/plain', disposition: 'attachment' },
      ],
    });
  });

  it.each([
    [422, 'rejected'],
    [429, 'retryable'],
    [503, 'retryable'],
  ])('reports HTTP %s as %s', async (status, disposition) => {
    const { http } = edge(() => new Response(null, { status }));
    await expect(new CloudflareMailer(FROM, http).send(code)).rejects.toMatchObject({
      disposition,
      status,
    });
  });

  it.each([null, {}, { id: 7 }])(
    'does not claim a send the answer does not confirm',
    async (body) => {
      const { http } = edge(() => Response.json(body));
      await expect(new CloudflareMailer(FROM, http).send(code)).rejects.toThrow(
        /missing message id/,
      );
    },
  );

  it('skips an address that can never receive mail', async () => {
    const { http } = edge(() => Response.json({ id: 'msg_3' }));
    await expect(
      new CloudflareMailer(FROM, http).send({ ...code, to: 'someone@example.invalid' }),
    ).resolves.toBeUndefined();
    expect(http).not.toHaveBeenCalled();
  });
});
