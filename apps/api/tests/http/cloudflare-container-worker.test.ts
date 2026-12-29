import { describe, expect, it } from 'vitest';

import {
  HEADER_CONTAINER_SLOT,
  HEADER_CONTAINER_UNAVAILABLE,
  HEADER_FAILOVER_ALLOWED,
  MAX_FAILOVER_CLONE_BYTES,
  PRIMARY_IDLE_TIMEOUT_MS,
  STANDBY_IDLE_TIMEOUT_MS,
  createContainerController,
  routeWithFailover,
} from '../../cloudflare/container-lifecycle.mjs';
import type {
  ContainerBinding,
  ContainerController,
  ContainerControllerTimings,
  ContainerStartOptions,
  ContainerTcpPort,
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
  FailoverWorkerEnv,
} from '../../cloudflare/container-lifecycle.mjs';

interface FakeClock {
  now(): number;
  sleep(ms: number): Promise<void>;
  advance(ms: number): void;
}

function createFakeClock(): FakeClock {
  let timeMs = 0;
  return {
    now: (): number => timeMs,
    sleep: async (ms: number): Promise<void> => {
      timeMs += ms;
      await Promise.resolve();
    },
    advance: (ms: number): void => {
      timeMs += ms;
    },
  };
}

interface StartCallRecord {
  enableInternet: boolean;
  env: Record<string, string>;
}

interface TestContainerHarness {
  binding: ContainerBinding;
  controller: ContainerController;
  clock: FakeClock;
  startCalls: StartCallRecord[];
  routeMailCount(): number;
  keepWarmTimeouts: number[];
  portFetchCount(): number;
  healthProbeCount(): number;
  forwardedRequests: Request[];
  setRunning(value: boolean): void;
  resolveMonitor(): void;
}

interface HarnessOptions {
  initialRunning?: boolean;
  onStart?(callIndex: number, binding: ContainerBinding): Promise<void> | void;
  onHealthProbe?(probeIndex: number, binding: ContainerBinding): Promise<Response> | Response;
  onFetch?(
    request: Request,
    callIndex: number,
    binding: ContainerBinding,
  ): Promise<Response> | Response;
  timings?: ContainerControllerTimings;
}

function createHarness(options: HarnessOptions = {}): TestContainerHarness {
  const clock = createFakeClock();
  const startCalls: StartCallRecord[] = [];
  const keepWarmTimeouts: number[] = [];
  const forwardedRequests: Request[] = [];
  let routeMailCalls = 0;
  let portFetches = 0;
  let healthProbes = 0;
  let monitorResolver: (() => void) | undefined;

  const binding: ContainerBinding = {
    running: options.initialRunning ?? false,
    start: async (startOptions: ContainerStartOptions): Promise<void> => {
      const callIndex = startCalls.length;
      startCalls.push({
        enableInternet: startOptions.enableInternet,
        env: { ...startOptions.env },
      });
      if (options.onStart) {
        await options.onStart(callIndex, binding);
        return;
      }
      binding.running = true;
    },
    getTcpPort: (): ContainerTcpPort => ({
      fetch: async (request: Request): Promise<Response> => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/health' && request.headers.get('x-forwarded-host') === null) {
          const probeIndex = healthProbes;
          healthProbes += 1;
          if (options.onHealthProbe) {
            return options.onHealthProbe(probeIndex, binding);
          }
          return new Response('ok', { status: 200 });
        }
        const callIndex = portFetches;
        portFetches += 1;
        forwardedRequests.push(request);
        if (options.onFetch) {
          return options.onFetch(request, callIndex, binding);
        }
        return Response.json({ ok: true });
      },
    }),
    monitor: (): Promise<void> =>
      new Promise<void>((resolve) => {
        monitorResolver = resolve;
      }),
  };

  const controller = createContainerController({
    container: binding,
    env: { APP_MODE: 'production', EMPTY_VALUE: '' },
    routeMail: async (): Promise<void> => {
      routeMailCalls += 1;
      await Promise.resolve();
    },
    keepWarm: async (timeoutMs: number): Promise<void> => {
      keepWarmTimeouts.push(timeoutMs);
      await Promise.resolve();
    },
    now: (): number => clock.now(),
    sleep: (ms: number): Promise<void> => clock.sleep(ms),
    ...(options.timings ? { timings: options.timings } : {}),
  });

  return {
    binding,
    controller,
    clock,
    startCalls,
    keepWarmTimeouts,
    forwardedRequests,
    routeMailCount: (): number => routeMailCalls,
    portFetchCount: (): number => portFetches,
    healthProbeCount: (): number => healthProbes,
    setRunning: (value: boolean): void => {
      binding.running = value;
    },
    resolveMonitor: (): void => {
      monitorResolver?.();
    },
  };
}

interface StubCallRecord {
  slot: string;
  request: Request;
}

interface FakeFailoverEnvResult {
  env: FailoverWorkerEnv;
  calls: StubCallRecord[];
}

type SlotHandler = (request: Request) => Promise<Response> | Response;

interface SlotHandlers {
  primary: SlotHandler;
  standby: SlotHandler;
}

function createFailoverEnv(handlers: SlotHandlers): FakeFailoverEnvResult {
  const calls: StubCallRecord[] = [];
  const namespace: DurableObjectNamespaceLike = {
    idFromName: (name: string): unknown => name,
    get: (id: unknown): DurableObjectStubLike => {
      const slot = String(id);
      return {
        fetch: async (request: Request): Promise<Response> => {
          calls.push({ slot, request });
          if (slot === 'standby') {
            return handlers.standby(request);
          }
          return handlers.primary(request);
        },
      };
    },
  };
  return { env: { DOCKET_API_CONTAINER: namespace }, calls };
}

describe('createContainerController', () => {
  it('coalesces 10 concurrent requests into a single container start', async () => {
    const harness = createHarness();
    const requests = Array.from({ length: 10 }, (_, index) =>
      harness.controller.handleRequest(
        new Request(`https://api.clearthedocket.com/v1/items?i=${index}`),
      ),
    );

    const responses = await Promise.all(requests);

    expect(harness.startCalls).toHaveLength(1);
    expect(harness.routeMailCount()).toBe(1);
    expect(harness.keepWarmTimeouts).toEqual([PRIMARY_IDLE_TIMEOUT_MS]);
    expect(harness.startCalls[0]?.env['APP_MODE']).toBe('production');
    expect(harness.startCalls[0]?.env['EMPTY_VALUE']).toBeUndefined();
    for (const response of responses) {
      expect(response.status).toBe(200);
    }
  });

  it('retries transient no-container-instance rollout errors until start succeeds', async () => {
    const harness = createHarness({
      onStart: (_callIndex, binding) => {
        if (harness.startCalls.length < 3) {
          throw new Error(
            'There is no container instance that can be provided to this Durable Object, try again later',
          );
        }
        binding.running = true;
      },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );

    expect(response.status).toBe(200);
    expect(harness.startCalls).toHaveLength(3);
  });

  it('tolerates already-running errors from container.start and proceeds to health check', async () => {
    const harness = createHarness({
      onStart: (_callIndex, binding) => {
        binding.running = true;
        throw new Error('Container is already running');
      },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );

    expect(response.status).toBe(200);
    expect(harness.startCalls).toHaveLength(1);
    expect(harness.healthProbeCount()).toBe(1);
  });

  it('restarts the container when it exits mid-boot during health polling', async () => {
    const harness = createHarness({
      onHealthProbe: (probeIndex, binding) => {
        if (probeIndex === 0) {
          binding.running = false;
          throw new Error('The container is not running, consider calling start()');
        }
        return new Response('ok', { status: 200 });
      },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );

    expect(response.status).toBe(200);
    expect(harness.startCalls).toHaveLength(2);
    expect(harness.healthProbeCount()).toBe(2);
  });

  it('returns 503 with Retry-After and never calls port.fetch when startup deadline expires', async () => {
    const harness = createHarness({
      onStart: () => {
        throw new Error(
          'There is no container instance that can be provided to this Durable Object, try again later',
        );
      },
      timings: { finalStartupBudgetMs: 1_500, pollInitialMs: 250, pollMaxMs: 500 },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBe('1');
    expect(body.error).toBe('service_unavailable');
    expect(harness.portFetchCount()).toBe(0);
  });

  it('restarts and retries GET once when port.fetch fails after container stops mid-request', async () => {
    const harness = createHarness({
      onFetch: (_request, callIndex, binding) => {
        if (callIndex === 0) {
          binding.running = false;
          throw new Error('The container is not running, consider calling start()');
        }
        return Response.json({ recovered: true });
      },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/tasks'),
    );
    const body = (await response.json()) as { recovered: boolean };

    expect(response.status).toBe(200);
    expect(body.recovered).toBe(true);
    expect(harness.startCalls).toHaveLength(2);
  });

  it('returns 503 with internal header when failover is allowed and port.fetch drops', async () => {
    const harness = createHarness({
      onFetch: (_request, _callIndex, binding) => {
        binding.running = false;
        throw new Error('The container is not running, consider calling start()');
      },
    });

    const headers = new Headers();
    headers.set(HEADER_FAILOVER_ALLOWED, '1');
    headers.set(HEADER_CONTAINER_SLOT, 'primary');

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/tasks', { headers }),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBe('1');
    expect(harness.portFetchCount()).toBe(1);
    expect(harness.forwardedRequests[0]?.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();
    expect(harness.forwardedRequests[0]?.headers.get(HEADER_CONTAINER_SLOT)).toBeNull();
  });

  it('uses the shorter 3-minute idle timeout for standby and strips internal headers', async () => {
    const harness = createHarness();
    const headers = new Headers();
    headers.set(HEADER_CONTAINER_SLOT, 'standby');

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/tasks', { headers }),
    );

    expect(response.status).toBe(200);
    expect(harness.keepWarmTimeouts).toEqual([STANDBY_IDLE_TIMEOUT_MS]);
    expect(harness.forwardedRequests[0]?.headers.get(HEADER_CONTAINER_SLOT)).toBeNull();
  });

  it('clears ready state when container monitor settles after exit', async () => {
    const harness = createHarness();
    const first = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );
    expect(first.status).toBe(200);
    expect(harness.controller.isReady()).toBe(true);

    harness.setRunning(false);
    harness.resolveMonitor();
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.controller.isReady()).toBe(false);
  });
});

describe('routeWithFailover', () => {
  it('routes healthy traffic solely to primary without touching standby', async () => {
    const { env, calls } = createFailoverEnv({
      primary: () => Response.json({ slot: 'primary' }),
      standby: () => Response.json({ slot: 'standby' }),
    });

    const response = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/tasks'),
      env,
    );
    const body = (await response.json()) as { slot: string };

    expect(response.status).toBe(200);
    expect(body.slot).toBe('primary');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slot).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_CONTAINER_SLOT)).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBe('1');
  });

  it('fails over GET and POST JSON body to standby when primary is unavailable and strips internal headers', async () => {
    let receivedPostBody = '';
    const { env, calls } = createFailoverEnv({
      primary: () =>
        new Response('unavailable', {
          status: 503,
          headers: { [HEADER_CONTAINER_UNAVAILABLE]: '1' },
        }),
      standby: async (request) => {
        if (request.method === 'POST') {
          receivedPostBody = await request.text();
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            [HEADER_CONTAINER_UNAVAILABLE]: '1',
            [HEADER_CONTAINER_SLOT]: 'standby',
            [HEADER_FAILOVER_ALLOWED]: '1',
          },
        });
      },
    });

    const getRes = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/tasks'),
      env,
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBeNull();
    expect(getRes.headers.get(HEADER_CONTAINER_SLOT)).toBeNull();
    expect(getRes.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();

    const payload = JSON.stringify({ title: 'Ship zero-downtime rollout' });
    const postRes = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      }),
      env,
    );
    expect(postRes.status).toBe(200);
    expect(receivedPostBody).toBe(payload);
    expect(calls.map((c) => c.slot)).toEqual(['primary', 'standby', 'primary', 'standby']);
    expect(calls[3]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();
  });

  it('fails over to standby when primary throws a retryable Durable Object transport error', async () => {
    const { env, calls } = createFailoverEnv({
      primary: () => {
        throw new Error('Network connection lost');
      },
      standby: () => Response.json({ from: 'standby' }),
    });

    const response = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/health'),
      env,
    );
    const body = (await response.json()) as { from: string };

    expect(response.status).toBe(200);
    expect(body.from).toBe('standby');
    expect(calls.map((c) => c.slot)).toEqual(['primary', 'standby']);
  });

  it('prevents external callers from spoofing slot or failover headers', async () => {
    const { env, calls } = createFailoverEnv({
      primary: () => Response.json({ ok: true }),
      standby: () => Response.json({ ok: false }),
    });

    await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/tasks', {
        headers: {
          [HEADER_CONTAINER_SLOT]: 'standby',
          [HEADER_FAILOVER_ALLOWED]: '0',
        },
      }),
      env,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.slot).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_CONTAINER_SLOT)).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBe('1');
  });

  it('returns clean 503 JSON when both primary and standby fail with retryable errors', async () => {
    const { env } = createFailoverEnv({
      primary: () => {
        throw new Error('Durable Object reset because its code was updated');
      },
      standby: () => {
        throw new Error('The container is not running, consider calling start()');
      },
    });

    const response = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/tasks'),
      env,
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBeNull();
  });

  it('skips cloning for uploads larger than 5 MiB and sends directly to primary without failover flag', async () => {
    const { env, calls } = createFailoverEnv({
      primary: () => Response.json({ uploaded: true }),
      standby: () => Response.json({ uploaded: false }),
    });

    const response = await routeWithFailover(
      new Request('https://api.clearthedocket.com/v1/blobs', {
        method: 'POST',
        headers: {
          'content-length': String(MAX_FAILOVER_CLONE_BYTES + 1),
          'content-type': 'application/octet-stream',
        },
        body: 'stream-body',
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slot).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();
  });
});
