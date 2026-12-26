import { describe, expect, it, vi } from 'vitest';

import { CLOUDFLARE_MAIL_ENDPOINT } from '../../packages/mail/src/cloudflare';

vi.mock('cloudflare:workers', () => {
  class Base {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  }
  return { DurableObject: Base, WorkerEntrypoint: Base };
});

const TEN_MINUTES = 600_000;
const MAIL_ROUTE = 'DocketMail entrypoint';

interface ApiContainer {
  fetch(request: Request): Promise<Response>;
}

type Entry = new (ctx: unknown, env: unknown) => ApiContainer;

interface ApiWorker {
  DocketApiContainer: Entry;
  DocketMail: Entry;
}

interface RunningState {
  running: boolean;
}

/** A stand-in for the container Cloudflare attaches to the Durable Object. */
function fakeContainer(running: boolean) {
  return {
    running,
    start: vi.fn(function (this: RunningState) {
      this.running = true;
      return Promise.resolve();
    }),
    setInactivityTimeout: vi.fn(() => Promise.resolve()),
    interceptOutboundHttp: vi.fn(() => Promise.resolve()),
    getTcpPort: () => ({ fetch: () => Promise.resolve(new Response('ok')) }),
  };
}

async function loadWorker(): Promise<ApiWorker> {
  // @ts-expect-error -- The Worker entry is plain JavaScript that Cloudflare bundles.
  return (await import('../../apps/api/cloudflare/worker.mjs')) as ApiWorker;
}

async function apiContainer(container: ReturnType<typeof fakeContainer>): Promise<ApiContainer> {
  const worker = await loadWorker();
  const ctx = {
    container,
    exports: { DocketMail: MAIL_ROUTE },
    blockConcurrencyWhile: (work: () => Promise<void>) => work(),
  };
  return new worker.DocketApiContainer(ctx, {});
}

const request = (): Request => new Request('https://api.example.test/v1/health');

describe('the production API container', () => {
  it('stays up between requests after a cold start', async () => {
    const container = fakeContainer(false);
    const api = await apiContainer(container);
    expect(container.setInactivityTimeout).not.toHaveBeenCalled();

    expect((await api.fetch(request())).status).toBe(200);
    expect((await api.fetch(request())).status).toBe(200);
    expect(container.start).toHaveBeenCalledTimes(1);
    expect(container.setInactivityTimeout).toHaveBeenCalledExactlyOnceWith(TEN_MINUTES);
  });

  it('keeps a container that was already running when the Durable Object restarts', async () => {
    const container = fakeContainer(true);
    const api = await apiContainer(container);

    await vi.waitFor(() => {
      expect(container.setInactivityTimeout).toHaveBeenCalledExactlyOnceWith(TEN_MINUTES);
    });
    await api.fetch(request());
    expect(container.start).not.toHaveBeenCalled();
  });

  it('serves requests when Cloudflare refuses the timeout', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const container = fakeContainer(false);
    container.setInactivityTimeout.mockRejectedValue(new Error('refused'));

    expect((await (await apiContainer(container)).fetch(request())).status).toBe(200);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('routes mail to Cloudflare before the API starts', async () => {
    const container = fakeContainer(false);
    await (await apiContainer(container)).fetch(request());

    expect(container.interceptOutboundHttp).toHaveBeenCalledExactlyOnceWith(
      new URL(CLOUDFLARE_MAIL_ENDPOINT).host,
      MAIL_ROUTE,
    );
    expect(container.interceptOutboundHttp).toHaveBeenCalledBefore(container.start);
  });

  it('restores the mail route when the Durable Object restarts', async () => {
    const container = fakeContainer(true);
    await apiContainer(container);
    expect(container.interceptOutboundHttp).toHaveBeenCalledOnce();
  });

  it('serves requests when Cloudflare refuses the mail route', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const container = fakeContainer(false);
    container.interceptOutboundHttp.mockRejectedValue(new Error('refused'));

    expect((await (await apiContainer(container)).fetch(request())).status).toBe(200);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});

describe('the production mail route', () => {
  const message = { to: 'new@person.dev', subject: 'Your code', text: '123456' };
  const post = (body: string): Request =>
    new Request(CLOUDFLARE_MAIL_ENDPOINT, { method: 'POST', body });

  async function mailRoute(send: (message: unknown) => Promise<unknown>): Promise<ApiContainer> {
    return new (await loadWorker()).DocketMail({}, { DOCKET_EMAIL: { send } });
  }

  it('sends the message and answers with its id', async () => {
    const send = vi.fn(() => Promise.resolve({ messageId: 'msg_1' }));
    const response = await (await mailRoute(send)).fetch(post(JSON.stringify(message)));

    expect(await response.json()).toEqual({ id: 'msg_1' });
    expect(send).toHaveBeenCalledExactlyOnceWith(message);
  });

  it.each([
    ['E_RATE_LIMIT_EXCEEDED', 429],
    ['E_INTERNAL_SERVER_ERROR', 503],
    ['E_RECIPIENT_SUPPRESSED', 422],
  ])('answers %s with %s and keeps the address out of the log', async (code, status) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = Object.assign(new Error(`refused ${message.to}`), { code });
    const route = await mailRoute(() => Promise.reject(refused));

    expect((await route.fetch(post(JSON.stringify(message)))).status).toBe(status);
    expect(JSON.stringify(logged.mock.calls)).toContain(code);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(message.to);
    logged.mockRestore();
  });

  it('refuses a body that is not a message', async () => {
    const send = vi.fn();
    expect((await (await mailRoute(send)).fetch(post('not json'))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});
