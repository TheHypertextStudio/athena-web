import { describe, expect, it } from 'vitest';

import {
  HEADER_CONTAINER_SLOT,
  HEADER_CONTAINER_UNAVAILABLE,
  HEADER_FAILOVER_ALLOWED,
  HEADER_SLOT_PROBE,
  IDLE_TIMEOUT_MS,
  createContainerController,
} from '../../cloudflare/container-lifecycle.mjs';
import type {
  ContainerBinding,
  ContainerController,
  ContainerControllerTimings,
  ContainerLogger,
  ContainerStartOptions,
  ContainerTcpPort,
} from '../../cloudflare/container-lifecycle.mjs';

interface FakeClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

interface StartCallRecord {
  enableInternet: boolean;
  env: Record<string, string>;
}

interface LogRecord {
  message: string;
  context: Record<string, unknown> | undefined;
}

interface ErrorResponseBody {
  error: string;
}

interface RecoveredBody {
  recovered?: boolean;
}

interface TestContainerHarness {
  binding: ContainerBinding;
  controller: ContainerController;
  clock: FakeClock;
  startCalls: StartCallRecord[];
  keepWarmTimeouts: number[];
  forwardedRequests: Request[];
  warnings: LogRecord[];
  routeMailCount(): number;
  portFetchCount(): number;
  healthProbeCount(): number;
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

function createFakeClock(): FakeClock {
  let timeMs = 0;
  return {
    now: (): number => timeMs,
    sleep: async (ms: number): Promise<void> => {
      timeMs += ms;
      await Promise.resolve();
    },
  };
}

function createHarness(options: HarnessOptions = {}): TestContainerHarness {
  const clock = createFakeClock();
  const startCalls: StartCallRecord[] = [];
  const keepWarmTimeouts: number[] = [];
  const forwardedRequests: Request[] = [];
  const warnings: LogRecord[] = [];
  let routeMailCalls = 0;
  let portFetches = 0;
  let healthProbes = 0;
  let monitorResolver: (() => void) | undefined;

  const logger: ContainerLogger = {
    warn: (message: string, context?: Record<string, unknown>): void => {
      warnings.push({ message, context });
    },
  };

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
          return options.onHealthProbe
            ? options.onHealthProbe(probeIndex, binding)
            : new Response('ok', { status: 200 });
        }
        const callIndex = portFetches;
        portFetches += 1;
        forwardedRequests.push(request);
        return options.onFetch
          ? options.onFetch(request, callIndex, binding)
          : Response.json({ ok: true });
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
    logger,
    ...(options.timings ? { timings: options.timings } : {}),
  });

  return {
    binding,
    controller,
    clock,
    startCalls,
    keepWarmTimeouts,
    forwardedRequests,
    warnings,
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
    expect(harness.keepWarmTimeouts).toEqual([IDLE_TIMEOUT_MS]);
    expect(harness.startCalls[0]?.env['APP_MODE']).toBe('production');
    expect(harness.startCalls[0]?.env['EMPTY_VALUE']).toBeUndefined();
    for (const response of responses) {
      expect(response.status).toBe(200);
    }
  });

  it('retries transient no-container-instance rollout errors and logs warnings', async () => {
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
    expect(harness.warnings).toHaveLength(2);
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

  it('forces container.start when container.running is stale true and probe reports not running', async () => {
    const harness = createHarness({
      initialRunning: true,
      onHealthProbe: (probeIndex, binding) => {
        if (probeIndex === 0) {
          throw new Error('The container is not running, consider calling start()');
        }
        binding.running = true;
        return new Response('ok', { status: 200 });
      },
    });

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health'),
    );

    expect(response.status).toBe(200);
    expect(harness.startCalls).toHaveLength(1);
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
    const body = (await response.json()) as ErrorResponseBody;

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBe('1');
    expect(body.error).toBe('service_unavailable');
    expect(harness.portFetchCount()).toBe(0);
    expect(harness.warnings.some((entry) => entry.message.includes('deadline'))).toBe(true);
  });

  it('returns immediate 503 with zero wait and zero start calls when failover is allowed and stopped', async () => {
    const harness = createHarness({ initialRunning: false });
    const headers = new Headers();
    headers.set(HEADER_FAILOVER_ALLOWED, '1');
    headers.set(HEADER_CONTAINER_SLOT, 'primary');

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/health', { headers }),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBe('1');
    expect(harness.startCalls).toHaveLength(0);
    expect(harness.healthProbeCount()).toBe(0);
    expect(harness.clock.now()).toBe(0);
  });

  it('recovers warm running container on DO restart with one health probe and no start call', async () => {
    const harness = createHarness({ initialRunning: true });
    const headers = new Headers();
    headers.set(HEADER_FAILOVER_ALLOWED, '1');
    headers.set(HEADER_CONTAINER_SLOT, 'primary');

    const response = await harness.controller.handleRequest(
      new Request('https://api.clearthedocket.com/v1/tasks', { headers }),
    );

    expect(response.status).toBe(200);
    expect(harness.startCalls).toHaveLength(0);
    expect(harness.healthProbeCount()).toBe(1);
    expect(harness.keepWarmTimeouts).toEqual([IDLE_TIMEOUT_MS]);
    expect(harness.forwardedRequests[0]?.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();
    expect(harness.forwardedRequests[0]?.headers.get(HEADER_CONTAINER_SLOT)).toBeNull();
  });

  it('handles internal slot readiness probe without starting stopped container', async () => {
    const stoppedHarness = createHarness({ initialRunning: false });
    const probeHeaders = new Headers({
      [HEADER_SLOT_PROBE]: '1',
      [HEADER_CONTAINER_SLOT]: 'primary',
    });

    const stoppedRes = await stoppedHarness.controller.handleRequest(
      new Request('http://docket-slot.internal/__slot_ready', { headers: probeHeaders }),
    );
    expect(stoppedRes.status).toBe(503);
    expect(stoppedHarness.startCalls).toHaveLength(0);

    const warmHarness = createHarness({ initialRunning: true });
    const warmRes = await warmHarness.controller.handleRequest(
      new Request('http://docket-slot.internal/__slot_ready', { headers: probeHeaders }),
    );
    expect(warmRes.status).toBe(200);
    expect(warmHarness.startCalls).toHaveLength(0);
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
    const body = (await response.json()) as RecoveredBody;

    expect(response.status).toBe(200);
    expect(body.recovered).toBe(true);
    expect(harness.startCalls).toHaveLength(2);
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
