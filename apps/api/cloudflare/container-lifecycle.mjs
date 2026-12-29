export const CONTAINER_PORT = 8080;

/**
 * How long the active container outlives its last request. The scheduler calls the API every minute,
 * so ten minutes keeps the one active container warm while the inactive slot stays stopped.
 */
export const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

/** Backward-compatible alias for IDLE_TIMEOUT_MS. */
export const PRIMARY_IDLE_TIMEOUT_MS = IDLE_TIMEOUT_MS;

/** Backward-compatible alias for IDLE_TIMEOUT_MS. */
export const STANDBY_IDLE_TIMEOUT_MS = IDLE_TIMEOUT_MS;

export const FINAL_STARTUP_BUDGET_MS = 22_000;
export const STARTUP_POLL_INITIAL_MS = 250;
export const STARTUP_POLL_MAX_MS = 1_000;
export const MAX_FAILOVER_CLONE_BYTES = 5 * 1024 * 1024;

export const HEADER_FAILOVER_ALLOWED = 'x-docket-failover-allowed';
export const HEADER_CONTAINER_SLOT = 'x-docket-container-slot';
export const HEADER_CONTAINER_UNAVAILABLE = 'x-docket-container-unavailable';
export const HEADER_SLOT_PROBE = 'x-docket-slot-probe';

export const CONTAINER_SLOTS = ['primary', 'standby'];

const RETRYABLE_SUBSTRINGS = [
  'no container instance',
  'container is not running',
  'not running',
  'failed to connect',
  'econnrefused',
  'connection refused',
  'container exited',
  'container stopped',
  'durable object',
  'network connection lost',
];

const BOOT_CONTEXT_SUBSTRINGS = ['container', 'tcp', 'port', 'boot'];

const ALREADY_RUNNING_SUBSTRINGS = ['already running', 'already started'];

const INTERNAL_HEADERS = [
  HEADER_FAILOVER_ALLOWED,
  HEADER_CONTAINER_SLOT,
  HEADER_CONTAINER_UNAVAILABLE,
  HEADER_SLOT_PROBE,
];

/** Error thrown when a container cannot become ready within the caller's startup deadline. */
export class ContainerUnavailableError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'ContainerUnavailableError';
  }
}

function getErrorMessage(error) {
  if (error instanceof Error) return error.message.toLowerCase();
  if (typeof error === 'string') return error.toLowerCase();
  return '';
}

/** Return true for transient Cloudflare Container or Durable Object lifecycle errors. */
export function isRetryableContainerError(error) {
  if (error instanceof ContainerUnavailableError) return true;
  const message = getErrorMessage(error);
  if (!message) return false;
  if (RETRYABLE_SUBSTRINGS.some((token) => message.includes(token))) return true;
  return (
    message.includes('internal error') &&
    BOOT_CONTEXT_SUBSTRINGS.some((token) => message.includes(token))
  );
}

/** Return true when Cloudflare reports that the container is already starting or running. */
export function isAlreadyRunningError(error) {
  const message = getErrorMessage(error);
  if (!message) return false;
  return ALREADY_RUNNING_SUBSTRINGS.some((token) => message.includes(token));
}

/** Collect non-empty string environment variables from the Worker env for container startup. */
export function collectContainerEnv(env) {
  const out = {
    NODE_ENV: 'production',
    PORT: String(CONTAINER_PORT),
  };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.length > 0) {
      out[key] = value;
    }
  }
  return out;
}

/** Build a clean 503 response instead of letting Cloudflare turn container startup gaps into 1101. */
export function buildContainerUnavailableResponse(options) {
  const headers = new Headers({
    'content-type': 'application/json',
    'retry-after': '5',
    'cache-control': 'no-store',
  });
  if (options?.internal) {
    headers.set(HEADER_CONTAINER_UNAVAILABLE, '1');
  }
  return new Response(
    JSON.stringify({
      error: 'service_unavailable',
      message: 'API container is starting or rolling out. Retry shortly.',
    }),
    { status: 503, headers },
  );
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripInternalHeaders(response) {
  if (!INTERNAL_HEADERS.some((header) => response.headers.has(header))) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const header of INTERNAL_HEADERS) {
    headers.delete(header);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildForwardedRequest(request) {
  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(request.url);
  targetUrl.protocol = 'http:';
  targetUrl.host = 'container';

  const headers = new Headers(request.headers);
  for (const header of INTERNAL_HEADERS) {
    headers.delete(header);
  }
  if (!headers.has('x-forwarded-host')) {
    headers.set('x-forwarded-host', incomingUrl.host);
  }
  if (!headers.has('x-forwarded-proto')) {
    headers.set('x-forwarded-proto', incomingUrl.protocol.slice(0, -1));
  }
  const clientIp = headers.get('cf-connecting-ip');
  if (clientIp && !headers.has('x-forwarded-for')) {
    headers.set('x-forwarded-for', clientIp);
  }

  const isBodyless = request.method === 'GET' || request.method === 'HEAD';
  return new Request(targetUrl, {
    method: request.method,
    headers,
    body: isBodyless ? null : request.body,
    redirect: 'manual',
  });
}

/** Create a single-flight container controller for DocketApiContainer. */
export function createContainerController(options) {
  const {
    container,
    env,
    routeMail,
    keepWarm,
    now = Date.now,
    sleep = defaultSleep,
    portNumber = CONTAINER_PORT,
    timings,
    logger = console,
  } = options;

  const idleTimeoutDefaultMs =
    timings?.idleTimeoutMs ?? timings?.primaryIdleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const finalStartupBudgetMs = timings?.finalStartupBudgetMs ?? FINAL_STARTUP_BUDGET_MS;
  const pollInitialMs = timings?.pollInitialMs ?? STARTUP_POLL_INITIAL_MS;
  const pollMaxMs = timings?.pollMaxMs ?? STARTUP_POLL_MAX_MS;

  let ready = false;
  let readyPromise = undefined;
  let monitorAttached = false;

  function attachMonitor() {
    if (typeof container?.monitor !== 'function' || monitorAttached) return;
    monitorAttached = true;
    void Promise.resolve(container.monitor())
      .catch(() => undefined)
      .finally(() => {
        ready = false;
        monitorAttached = false;
      });
  }

  async function sleepWithCap(backoffMs, deadline) {
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    await sleep(Math.min(backoffMs, remaining));
    return true;
  }

  async function probeWarmPort(idleTimeoutMs) {
    if (!container) {
      throw new Error('Cloudflare Container binding is not attached to DocketApiContainer');
    }
    const port = container.getTcpPort(portNumber);
    if (container.running && ready) {
      return port;
    }
    if (!container.running) {
      ready = false;
      return undefined;
    }
    try {
      const probe = await port.fetch(new Request('http://container/v1/health'));
      await probe.body?.cancel();
      if (probe.status > 0) {
        attachMonitor();
        await keepWarm(idleTimeoutMs);
        ready = true;
        return port;
      }
    } catch {
      ready = false;
      return undefined;
    }
    ready = false;
    return undefined;
  }

  async function startContainerIfStopped(deadline, backoffRef, slot, forceStart) {
    if (container.running && !forceStart) return true;
    await routeMail();
    try {
      await container.start({
        enableInternet: true,
        env: collectContainerEnv(env),
      });
      return true;
    } catch (error) {
      if (isAlreadyRunningError(error)) return true;
      if (!isRetryableContainerError(error)) throw error;
      ready = false;
      logger.warn('Retrying container start after transient error', {
        slot,
        running: Boolean(container.running),
        error: getErrorMessage(error),
      });
      await sleepWithCap(backoffRef.ms, deadline);
      backoffRef.ms = Math.min(backoffRef.ms * 2, pollMaxMs);
      return false;
    }
  }

  async function waitForReadyPort(port, deadline) {
    let backoffMs = pollInitialMs;
    while (now() < deadline) {
      if (!container.running) {
        ready = false;
        return { port: undefined, forceStart: false };
      }
      try {
        const probe = await port.fetch(new Request('http://container/v1/health'));
        await probe.body?.cancel();
        if (probe.status > 0) {
          ready = true;
          return { port, forceStart: false };
        }
      } catch (error) {
        const message = getErrorMessage(error);
        if (message.includes('not running')) {
          ready = false;
          return { port: undefined, forceStart: true };
        }
        if (!container.running) {
          ready = false;
          return { port: undefined, forceStart: false };
        }
      }
      if (!(await sleepWithCap(backoffMs, deadline))) break;
      backoffMs = Math.min(backoffMs * 2, pollMaxMs);
    }
    return { port: undefined, forceStart: false };
  }

  async function startAndWait(deadline, idleTimeoutMs, slot) {
    const port = container.getTcpPort(portNumber);
    const backoffRef = { ms: pollInitialMs };
    let forceStart = false;
    while (now() < deadline) {
      const started = await startContainerIfStopped(deadline, backoffRef, slot, forceStart);
      if (!started) continue;
      forceStart = false;
      attachMonitor();
      await keepWarm(idleTimeoutMs);
      const result = await waitForReadyPort(port, deadline);
      if (result.port) return result.port;
      forceStart = result.forceStart;
    }
    logger.warn('Container startup deadline exceeded', {
      slot,
      running: Boolean(container.running),
    });
    throw new ContainerUnavailableError(
      'API container did not become ready before the startup deadline',
    );
  }

  async function ensureRunning(ensureOptions) {
    if (!container) {
      throw new Error('Cloudflare Container binding is not attached to DocketApiContainer');
    }
    const budgetMs = ensureOptions?.budgetMs ?? finalStartupBudgetMs;
    const idleTimeoutMs = ensureOptions?.idleTimeoutMs ?? idleTimeoutDefaultMs;
    const slot = ensureOptions?.slot ?? 'primary';
    const deadline = now() + budgetMs;

    while (true) {
      if (container.running && ready) {
        return container.getTcpPort(portNumber);
      }
      if (!readyPromise) {
        const attempt = startAndWait(deadline, idleTimeoutMs, slot).finally(() => {
          readyPromise = undefined;
        });
        readyPromise = attempt;
      }
      const inFlight = readyPromise;
      try {
        return await inFlight;
      } catch (error) {
        if (isRetryableContainerError(error) && now() < deadline) {
          continue;
        }
        throw error;
      }
    }
  }

  async function handleSlotProbe(slot) {
    try {
      const port = await probeWarmPort(idleTimeoutDefaultMs);
      if (port) {
        return Response.json({ ready: true, slot }, { status: 200 });
      }
      return buildContainerUnavailableResponse({ internal: true });
    } catch (error) {
      if (isRetryableContainerError(error)) {
        return buildContainerUnavailableResponse({ internal: true });
      }
      throw error;
    }
  }

  async function handleRequest(request) {
    const slot = request.headers.get(HEADER_CONTAINER_SLOT) || 'primary';
    if (request.headers.get(HEADER_SLOT_PROBE) === '1') {
      return handleSlotProbe(slot);
    }

    const failoverAllowed = request.headers.get(HEADER_FAILOVER_ALLOWED) === '1';
    const isBodyless = request.method === 'GET' || request.method === 'HEAD';
    const deadline = now() + finalStartupBudgetMs;

    let port;
    try {
      if (failoverAllowed) {
        port = await probeWarmPort(idleTimeoutDefaultMs);
        if (!port) {
          return buildContainerUnavailableResponse({ internal: true });
        }
      } else {
        port = await ensureRunning({
          budgetMs: finalStartupBudgetMs,
          idleTimeoutMs: idleTimeoutDefaultMs,
          slot,
        });
      }
    } catch (error) {
      if (isRetryableContainerError(error)) {
        return buildContainerUnavailableResponse({ internal: true });
      }
      throw error;
    }

    try {
      return await port.fetch(buildForwardedRequest(request));
    } catch (error) {
      if (!isRetryableContainerError(error)) throw error;
      ready = false;
      if (!isBodyless || failoverAllowed) {
        return buildContainerUnavailableResponse({ internal: true });
      }
    }

    const remainingMs = Math.max(0, deadline - now());
    if (remainingMs <= 0) {
      return buildContainerUnavailableResponse({ internal: true });
    }
    try {
      const retryPort = await ensureRunning({
        budgetMs: remainingMs,
        idleTimeoutMs: idleTimeoutDefaultMs,
        slot,
      });
      return await retryPort.fetch(buildForwardedRequest(request));
    } catch (error) {
      if (isRetryableContainerError(error)) {
        ready = false;
        return buildContainerUnavailableResponse({ internal: true });
      }
      throw error;
    }
  }

  return {
    ensureRunning,
    handleRequest,
    attachMonitor,
    isReady: () => ready,
  };
}

function canCloneForFailover(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  const contentLength = request.headers.get('content-length');
  if (contentLength === null || contentLength.trim() === '') return true;
  const parsed = Number(contentLength);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_FAILOVER_CLONE_BYTES;
}

function otherSlotOf(slot) {
  return slot === 'primary' ? 'standby' : 'primary';
}

function withSlotHeaders(request, slot, failoverAllowed) {
  const headers = new Headers(request.headers);
  for (const header of INTERNAL_HEADERS) {
    headers.delete(header);
  }
  headers.set(HEADER_CONTAINER_SLOT, slot);
  if (failoverAllowed) {
    headers.set(HEADER_FAILOVER_ALLOWED, '1');
  }
  return new Request(request, { headers });
}

function getSlotStub(env, slot) {
  const id = env.DOCKET_API_CONTAINER.idFromName(slot);
  return env.DOCKET_API_CONTAINER.get(id);
}

function isAvailableResponse(response) {
  return !(response.status === 503 && response.headers.get(HEADER_CONTAINER_UNAVAILABLE) === '1');
}

async function probeSlotReady(env, slot) {
  const headers = new Headers({
    [HEADER_CONTAINER_SLOT]: slot,
    [HEADER_SLOT_PROBE]: '1',
  });
  try {
    const response = await getSlotStub(env, slot).fetch(
      new Request('http://docket-slot.internal/__slot_ready', {
        method: 'GET',
        headers,
      }),
    );
    await response.body?.cancel();
    return response.status === 200;
  } catch {
    return false;
  }
}

/**
 * Create a symmetric active-slot failover router that remembers the last healthy slot in isolate
 * memory so steady-state traffic avoids probing an inactive slot.
 */
export function createFailoverRouter(initialSlot = 'primary') {
  let preferredSlot = initialSlot === 'standby' ? 'standby' : 'primary';

  async function routeLargeUpload(request, env, preferred, other) {
    let targetSlot = other;
    if (await probeSlotReady(env, preferred)) {
      targetSlot = preferred;
    } else if (await probeSlotReady(env, other)) {
      targetSlot = other;
    }
    try {
      const response = await getSlotStub(env, targetSlot).fetch(
        withSlotHeaders(request, targetSlot, false),
      );
      if (isAvailableResponse(response)) {
        preferredSlot = targetSlot;
        return stripInternalHeaders(response);
      }
      await response.body?.cancel();
      return buildContainerUnavailableResponse({ internal: false });
    } catch (error) {
      if (isRetryableContainerError(error)) {
        return buildContainerUnavailableResponse({ internal: false });
      }
      throw error;
    }
  }

  async function fetch(request, env) {
    const preferred = preferredSlot;
    const other = otherSlotOf(preferred);

    if (!canCloneForFailover(request)) {
      return routeLargeUpload(request, env, preferred, other);
    }

    const isBodyless = request.method === 'GET' || request.method === 'HEAD';
    const fallbackSource = isBodyless ? null : request.clone();

    try {
      const firstResponse = await getSlotStub(env, preferred).fetch(
        withSlotHeaders(request, preferred, true),
      );
      if (isAvailableResponse(firstResponse)) {
        await fallbackSource?.body?.cancel();
        return stripInternalHeaders(firstResponse);
      }
      await firstResponse.body?.cancel();
    } catch (error) {
      if (!isRetryableContainerError(error)) {
        await fallbackSource?.body?.cancel();
        throw error;
      }
    }

    try {
      const secondResponse = await getSlotStub(env, other).fetch(
        withSlotHeaders(fallbackSource ?? request, other, false),
      );
      if (isAvailableResponse(secondResponse)) {
        preferredSlot = other;
        return stripInternalHeaders(secondResponse);
      }
      await secondResponse.body?.cancel();
    } catch (error) {
      if (!isRetryableContainerError(error)) {
        throw error;
      }
    }

    if (isBodyless) {
      try {
        const finalResponse = await getSlotStub(env, preferred).fetch(
          withSlotHeaders(request, preferred, false),
        );
        if (isAvailableResponse(finalResponse)) {
          preferredSlot = preferred;
          return stripInternalHeaders(finalResponse);
        }
        await finalResponse.body?.cancel();
      } catch (error) {
        if (!isRetryableContainerError(error)) {
          throw error;
        }
      }
    }

    return buildContainerUnavailableResponse({ internal: false });
  }

  return {
    fetch,
    getPreferredSlot: () => preferredSlot,
  };
}

const defaultRouter = createFailoverRouter('primary');

/** Route incoming API traffic to the preferred active slot with symmetric failover. */
export async function routeWithFailover(request, env) {
  return defaultRouter.fetch(request, env);
}
