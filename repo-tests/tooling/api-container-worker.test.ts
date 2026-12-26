import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

const TEN_MINUTES = 600_000;

interface ApiContainer {
  fetch(request: Request): Promise<Response>;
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
    getTcpPort: () => ({ fetch: () => Promise.resolve(new Response('ok')) }),
  };
}

async function apiContainer(container: ReturnType<typeof fakeContainer>): Promise<ApiContainer> {
  // @ts-expect-error -- The Worker entry is plain JavaScript that Cloudflare bundles.
  const worker = (await import('../../apps/api/cloudflare/worker.mjs')) as {
    DocketApiContainer: new (ctx: unknown, env: unknown) => ApiContainer;
  };
  const ctx = { container, blockConcurrencyWhile: (work: () => Promise<void>) => work() };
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

    expect(container.setInactivityTimeout).toHaveBeenCalledExactlyOnceWith(TEN_MINUTES);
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
});
