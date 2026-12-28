import { signInternalRequest, verifyInternalRequest } from './hmac';
import { workerFetch } from './transport';
import { isExecutionMessage } from '@docket/athena/execution-protocol';

const NONCE_CLAIM_PATH = '/internal/athena/execution/nonces/claim';
const MAX_REQUEST_BYTES = 4096;
const DEFAULT_OUTBOUND_TIMEOUT_MS = 10_000;

/** Secrets and binding surface needed by the runner's signed HTTP ingress. */
export interface RunnerHttpEnv {
  readonly ATHENA_RUN_QUEUE: Pick<Queue, 'send'>;
  readonly ATHENA_WORKFLOW: Pick<Workflow, 'get'>;
  /** Signs this Worker's outbound requests to Docket (verified against the same secret there). */
  readonly CLOUDFLARE_TO_DOCKET_HMAC_SECRET: string;
  /** The Docket API origin this Worker calls — the runner side of `CLOUDFLARE_ATHENA_RUNNER_URL`. */
  readonly DOCKET_API_URL: string;
  /** Verifies inbound requests Docket signs (the other direction of the HMAC pair). */
  readonly DOCKET_TO_CLOUDFLARE_HMAC_SECRET: string;
  /** Commit SHA embedded at deploy time so releases can verify runner/API parity. */
  readonly DOCKET_BUILD_REVISION?: string;
}

/** Injectable network boundary used to persist replay nonces in Docket. */
export interface RunnerHttpDependencies {
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
}

async function readBoundedBody(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let body = '';
  try {
    for (;;) {
      const chunk = (await reader.read()) as ReadableStreamReadResult<Uint8Array>;
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel('request too large');
        return null;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return body + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/** Persist an authenticated Docket-to-Cloudflare nonce before accepting its side effect. */
async function claimInboundNonce(
  env: RunnerHttpEnv,
  dependencies: RunnerHttpDependencies,
  nonce: string,
  expiresAtMs: number,
): Promise<boolean> {
  const body = JSON.stringify({ direction: 'docket_to_cloudflare', nonce, expiresAtMs });
  const headers = await signInternalRequest({
    secret: env.CLOUDFLARE_TO_DOCKET_HMAC_SECRET,
    method: 'POST',
    path: NONCE_CLAIM_PATH,
    body,
  });
  const response = await dependencies.fetch(new URL(NONCE_CLAIM_PATH, env.DOCKET_API_URL), {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(dependencies.timeoutMs ?? DEFAULT_OUTBOUND_TIMEOUT_MS),
  });
  if (response.status === 409) return false;
  if (!response.ok) {
    throw new Error(`Docket nonce claim failed (${String(response.status)})`);
  }
  return true;
}

/**
 * Deliver one verified execution message to the queue or the running workflow.
 *
 * @remarks
 * Extracted from the request handler so adding the liveness route did not push that handler past
 * the complexity gate — the dispatch is a separable decision from the ingress checks around it.
 *
 * @param pathname - Which ingress accepted the message.
 * @param env - The Worker's bindings.
 * @param input - The verified execution message.
 * @throws when the workflow instance cannot be reached.
 */
async function dispatchExecution(
  pathname: string,
  env: RunnerHttpEnv,
  input: { readonly workflowId: string },
): Promise<void> {
  if (pathname === '/enqueue') {
    await env.ATHENA_RUN_QUEUE.send(input, { contentType: 'json' });
    return;
  }
  const instance = await env.ATHENA_WORKFLOW.get(input.workflowId);
  const status = await instance.status();
  if (status.status === 'unknown') {
    throw new Error('Athena Workflow instance is unavailable');
  }
  if (status.status === 'errored' || status.status === 'terminated') {
    await instance.restart();
  }
  await instance.sendEvent({ type: 'docket_wake', payload: {} });
}

/**
 * Answer the ingress checks that do not need a verified body.
 *
 * @param request - The inbound request.
 * @param url - Its parsed URL.
 * @returns a response when the request is answered here, `null` when it should continue.
 */
function earlyResponse(request: Request, url: URL, env: RunnerHttpEnv): Response | null {
  // Liveness, deliberately unsigned: a health probe holds neither HMAC secret, and the answer
  // ("this Worker is running") is not information worth authenticating.
  if (request.method === 'GET' && url.pathname === '/healthz') {
    const trimmed = env.DOCKET_BUILD_REVISION?.trim();
    const revision = trimmed !== undefined && trimmed.length > 0 ? trimmed : 'unknown';
    return Response.json(
      { status: 'ok', service: 'docket-athena-runner', revision },
      { headers: { 'docket-revision': revision } },
    );
  }
  if (request.method !== 'POST' || (url.pathname !== '/enqueue' && url.pathname !== '/wake')) {
    return Response.json({ error: 'not_found' }, { status: 404 });
  }
  return null;
}

/** Build the signed `/enqueue` and `/wake` handler with an injectable Docket transport. */
export function createRunnerFetchHandler(
  dependencies: RunnerHttpDependencies = { fetch: workerFetch },
): (request: Request, env: RunnerHttpEnv) => Promise<Response> {
  return async (request, env) => {
    const url = new URL(request.url);
    const early = earlyResponse(request, url, env);
    if (early) return early;

    const body = await readBoundedBody(request);
    if (body === null) {
      return Response.json({ error: 'request_too_large' }, { status: 413 });
    }

    let verification;
    try {
      verification = await verifyInternalRequest({
        secret: env.DOCKET_TO_CLOUDFLARE_HMAC_SECRET,
        method: request.method,
        path: url.pathname,
        body,
        headers: request.headers,
        claimNonce: (nonce, expiresAtMs) =>
          claimInboundNonce(env, dependencies, nonce, expiresAtMs),
      });
    } catch {
      console.error(
        JSON.stringify({
          event: 'athena_runner_nonce_claim_failed',
          error: 'unavailable',
        }),
      );
      return Response.json({ error: 'nonce_store_unavailable' }, { status: 503 });
    }
    if (!verification.ok) {
      const status = verification.reason === 'replay' ? 409 : 401;
      return Response.json({ error: verification.reason }, { status });
    }

    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return Response.json({ error: 'invalid_json' }, { status: 400 });
    }
    if (!isExecutionMessage(input)) {
      return Response.json({ error: 'invalid_execution_message' }, { status: 400 });
    }

    await dispatchExecution(url.pathname, env, input);
    console.log(
      JSON.stringify({
        event: url.pathname === '/enqueue' ? 'athena_generation_enqueued' : 'athena_wait_woken',
        workflowId: input.workflowId,
      }),
    );
    return Response.json({ accepted: true }, { status: 202 });
  };
}
