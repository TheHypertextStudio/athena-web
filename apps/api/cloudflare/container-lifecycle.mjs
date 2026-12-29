export const CONTAINER_PORT = 8080;

/**
 * How long the primary container outlives its last request. The scheduler calls the API every minute,
 * so ten minutes keeps one warm process serving without paying for idle restarts.
 */
export const PRIMARY_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * How long the deploy-only standby container stays alive after taking failover traffic. Three minutes
 * covers a gradual container replacement while shutting standby down promptly once primary recovers.
 */
export const STANDBY_IDLE_TIMEOUT_MS = 3 * 60 * 1000;

export const PRIMARY_FAILOVER_BUDGET_MS = 6_000;
export const FINAL_STARTUP_BUDGET_MS = 22_000;
export const STARTUP_POLL_INITIAL_MS = 250;
export const STARTUP_POLL_MAX_MS = 1_000;
export const MAX_FAILOVER_CLONE_BYTES = 5 * 1024 * 1024;

export const HEADER_FAILOVER_ALLOWED = 'x-docket-failover-allowed';
export const HEADER_CONTAINER_SLOT = 'x-docket-container-slot';
export const HEADER_CONTAINER_UNAVAILABLE = 'x-docket-container-unavailable';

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
  headers.delete(HEADER_FAILOVER_ALLOWED);
  headers.delete(HEADER_CONTAINER_SLOT);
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
  } = options;

  const primaryIdleTimeoutMs = timings?.primaryIdleTimeoutMs ?? PRIMARY_IDLE_TIMEOUT_MS;
  const standbyIdleTimeoutMs = timings?.standbyIdleTimeoutMs ?? STANDBY_IDLE_TIMEOUT_MS;
  const primaryFailoverBudgetMs = timings?.primaryFailoverBudgetMs ?? PRIMARY_FAILOVER_BUDGET_MS;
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

  async function startContainerIfStopped(deadline, backoffRef) {
    if (container.running) return true;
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
        return undefined;
      }
      try {
        const probe = await port.fetch(new Request('http://container/v1/health'));
        await probe.body?.cancel();
        if (probe.status > 0) {
          ready = true;
          return port;
        }
      } catch {
        if (!container.running) {
          ready = false;
          return undefined;
        }
      }
      if (!(await sleepWithCap(backoffMs, deadline))) break;
      backoffMs = Math.min(backoffMs * 2, pollMaxMs);
    }
    return undefined;
  }

  async function startAndWait(deadline, idleTimeoutMs) {
    const port = container.getTcpPort(portNumber);
    const backoffRef = { ms: pollInitialMs };
    while (now() < deadline) {
      const started = await startContainerIfStopped(deadline, backoffRef);
      if (!started) continue;
      attachMonitor();
      await keepWarm(idleTimeoutMs);
      const readyPort = await waitForReadyPort(port, deadline);
      if (readyPort) return readyPort;
    }
    throw new ContainerUnavailableError(
      'API container did not become ready before the startup deadline',
    );
  }

  async function ensureRunning(ensureOptions) {
    if (!container) {
      throw new Error('Cloudflare Container binding is not attached to DocketApiContainer');
    }
    const budgetMs = ensureOptions?.budgetMs ?? finalStartupBudgetMs;
    const idleTimeoutMs = ensureOptions?.idleTimeoutMs ?? primaryIdleTimeoutMs;
    const deadline = now() + budgetMs;

    while (true) {
      if (container.running && ready) {
        return container.getTcpPort(portNumber);
      }
      if (!readyPromise) {
        const attempt = startAndWait(deadline, idleTimeoutMs).finally(() => {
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

  async function handleRequest(request) {
    const failoverAllowed = request.headers.get(HEADER_FAILOVER_ALLOWED) === '1';
    const slot = request.headers.get(HEADER_CONTAINER_SLOT) || 'primary';
    const budgetMs = failoverAllowed ? primaryFailoverBudgetMs : finalStartupBudgetMs;
    const idleTimeoutMs = slot === 'standby' ? standbyIdleTimeoutMs : primaryIdleTimeoutMs;
    const isBodyless = request.method === 'GET' || request.method === 'HEAD';
    const deadline = now() + budgetMs;

    let port;
    try {
      port = await ensureRunning({ budgetMs, idleTimeoutMs });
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
      const retryPort = await ensureRunning({ budgetMs: remainingMs, idleTimeoutMs });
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

function withSlotHeaders(request, slot, failoverAllowed) {
  const headers = new Headers(request.headers);
  headers.delete(HEADER_FAILOVER_ALLOWED);
  headers.delete(HEADER_CONTAINER_SLOT);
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

/** Route incoming API traffic to primary and fail over to standby only when primary is unavailable. */
export async function routeWithFailover(request, env) {
  const cloneable = canCloneForFailover(request);
  if (!cloneable) {
    try {
      const response = await getSlotStub(env, 'primary').fetch(
        withSlotHeaders(request, 'primary', false),
      );
      return stripInternalHeaders(response);
    } catch (error) {
      if (isRetryableContainerError(error)) {
        return buildContainerUnavailableResponse({ internal: false });
      }
      throw error;
    }
  }

  const isBodyless = request.method === 'GET' || request.method === 'HEAD';
  const fallbackSource = isBodyless ? null : request.clone();
  let primaryResponse;
  try {
    primaryResponse = await getSlotStub(env, 'primary').fetch(
      withSlotHeaders(request, 'primary', true),
    );
    if (primaryResponse.headers.get(HEADER_CONTAINER_UNAVAILABLE) !== '1') {
      await fallbackSource?.body?.cancel();
      return stripInternalHeaders(primaryResponse);
    }
    await primaryResponse.body?.cancel();
  } catch (error) {
    if (!isRetryableContainerError(error)) {
      await fallbackSource?.body?.cancel();
      throw error;
    }
  }

  try {
    const standbySource = fallbackSource ?? request;
    const standbyResponse = await getSlotStub(env, 'standby').fetch(
      withSlotHeaders(standbySource, 'standby', false),
    );
    return stripInternalHeaders(standbyResponse);
  } catch (error) {
    if (isRetryableContainerError(error)) {
      return buildContainerUnavailableResponse({ internal: false });
    }
    throw error;
  }
}
