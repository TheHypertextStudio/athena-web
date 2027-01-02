import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type FetchLike = typeof fetch;

export interface CallbackServerOptions {
  readonly expectedState: string;
  readonly timeoutMs: number;
}

export interface CallbackServerHandle {
  readonly ready: Promise<number>;
  readonly codePromise: Promise<string>;
  readonly close: () => void;
}

export interface RevokeTokenInput {
  readonly revocationEndpoint: string | null;
  readonly refreshToken: string | null;
  readonly clientId: string;
  readonly clientSecret: string | null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export async function fetchRecordOk(
  url: string,
  init: RequestInit,
  fetchImpl: FetchLike,
  label: string,
): Promise<Record<string, unknown>> {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    const suffix = bodyText === '' ? '' : `: ${bodyText.slice(0, 200)}`;
    throw new Error(`${label} failed with HTTP ${response.status}${suffix}`);
  }
  const payload = await response.json();
  if (!isRecord(payload)) {
    throw new Error(`${label} did not return a JSON object.`);
  }
  return payload;
}

export async function fetchFirstMetadata(
  candidates: readonly string[],
  fetchImpl: FetchLike,
  label: string,
): Promise<Record<string, unknown>> {
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      return await fetchRecordOk(candidate, { method: 'GET' }, fetchImpl, label);
    } catch (error: unknown) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} failed.`);
}

export function defaultOpenBrowser(url: string): Promise<void> {
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  return new Promise((resolve) => {
    execFile(cmd, [url], () => {
      resolve();
    });
  });
}

export function startLoopbackCallbackServer(options: CallbackServerOptions): CallbackServerHandle {
  let resolveCallback: ((code: string) => void) | null = null;
  let rejectCallback: ((error: Error) => void) | null = null;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = (outcome: string | Error): void => {
    if (settled) {
      return;
    }
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
    }
    server.close();
    if (outcome instanceof Error) {
      rejectCallback?.(outcome);
    } else {
      resolveCallback?.(outcome);
    }
  };

  const server = createServer((req, res) => {
    handleCallbackRequest(req, res, {
      expectedState: options.expectedState,
      onSuccess: (code) => {
        finish(code);
      },
      onFailure: (message) => {
        finish(new Error(message));
      },
    });
  });

  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
    timer = setTimeout(() => {
      finish(new Error('Timed out waiting for Docket sign-in callback.'));
    }, options.timeoutMs);
    timer.unref();
  });

  const ready = new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('Could not determine loopback callback port.'));
        return;
      }
      resolve(address.port);
    });
  });

  return {
    ready,
    codePromise,
    close: () => {
      if (!settled) {
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
        }
        server.close();
      }
    },
  };
}

export async function fetchProtectedResourceMetadata(
  mcpUrl: string,
  fetchImpl: FetchLike,
): Promise<Record<string, unknown>> {
  const parsed = new URL(mcpUrl);
  const pathSuffix = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  const candidates = [
    new URL(`/.well-known/oauth-protected-resource${pathSuffix}`, parsed.origin).toString(),
  ];
  if (pathSuffix !== '') {
    candidates.push(new URL('/.well-known/oauth-protected-resource', parsed.origin).toString());
  }
  return fetchFirstMetadata(candidates, fetchImpl, 'OAuth protected-resource discovery');
}

export async function fetchAuthorizationServerMetadata(
  authServer: string,
  fetchImpl: FetchLike,
): Promise<Record<string, unknown>> {
  const parsed = new URL(authServer);
  const pathSuffix = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  const candidates = [`${authServer.replace(/\/+$/, '')}/.well-known/oauth-authorization-server`];
  if (pathSuffix !== '') {
    candidates.push(
      new URL(`/.well-known/oauth-authorization-server${pathSuffix}`, parsed.origin).toString(),
    );
  }
  return fetchFirstMetadata(candidates, fetchImpl, 'OAuth authorization-server discovery');
}

export function firstStringEntry(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  return nonEmpty(value[0]);
}

export function requireMetadataString(meta: Record<string, unknown>, key: string): string {
  const value = nonEmpty(meta[key]);
  if (value === null) {
    throw new Error(`OAuth metadata is missing ${key}.`);
  }
  return value;
}

export function computeExpiresAtIso(expiresIn: unknown, now: () => number): string {
  const parsed = Number(expiresIn);
  const seconds = Number.isFinite(parsed) && parsed > 0 ? parsed : 900;
  return new Date(now() + seconds * 1000).toISOString();
}

export async function revokeRefreshToken(
  input: RevokeTokenInput,
  fetchImpl: FetchLike,
): Promise<void> {
  if (input.revocationEndpoint === null || input.refreshToken === null) {
    return;
  }
  const form = new URLSearchParams({
    token: input.refreshToken,
    token_type_hint: 'refresh_token',
    client_id: input.clientId,
  });
  if (input.clientSecret !== null) {
    form.set('client_secret', input.clientSecret);
  }
  await fetchImpl(input.revocationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  }).catch(() => undefined);
}

interface CallbackHandlers {
  readonly expectedState: string;
  readonly onSuccess: (code: string) => void;
  readonly onFailure: (message: string) => void;
}

function htmlPage(title: string, message: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 3rem; max-width: 34rem; margin: 0 auto; line-height: 1.5; }
      h1 { font-size: 1.35rem; margin-bottom: 0.5rem; }
      p { color: #555; }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    <p>${message}</p>
  </body>
</html>
`;
}

function handleCallbackRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handlers: CallbackHandlers,
): void {
  const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (reqUrl.pathname !== '/callback') {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
    res.end('Not found');
    return;
  }
  const errorMessage = validateCallbackParams(reqUrl.searchParams, handlers.expectedState);
  if (errorMessage !== null) {
    res.writeHead(400, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
    res.end(htmlPage('Docket sign-in failed', errorMessage));
    handlers.onFailure(errorMessage);
    return;
  }
  const code = reqUrl.searchParams.get('code') ?? '';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
  res.end(
    htmlPage(
      'Docket is connected',
      'You can close this tab and return to your terminal or Curfew.',
    ),
  );
  handlers.onSuccess(code);
}

function validateCallbackParams(params: URLSearchParams, expectedState: string): string | null {
  for (const key of ['code', 'state', 'error']) {
    if (params.getAll(key).length > 1) {
      return `Duplicate "${key}" parameter in OAuth callback.`;
    }
  }
  const errorCode = params.get('error');
  if (errorCode !== null) {
    return `Authorization server returned an error: ${params.get('error_description') ?? errorCode}`;
  }
  if (params.get('state') !== expectedState) {
    return 'OAuth state mismatch. Please retry sign-in.';
  }
  if (nonEmpty(params.get('code')) === null) {
    return 'OAuth callback did not include an authorization code.';
  }
  return null;
}
