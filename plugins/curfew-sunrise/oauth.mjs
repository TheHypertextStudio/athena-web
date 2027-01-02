import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_MCP_URL = 'https://api.clearthedocket.com/mcp';
export const DEFAULT_WEB_URL = 'https://app.clearthedocket.com';
export const DEFAULT_SCOPES = 'work:read work:write offline_access';
export const CREDENTIALS_SCHEMA_VERSION = 'docket-sunrise-credentials/1';
const REFRESH_SKEW_MS = 60_000;

export function defaultConfigDir(env = process.env) {
  const override =
    typeof env.DOCKET_SUNRISE_CONFIG_DIR === 'string' ? env.DOCKET_SUNRISE_CONFIG_DIR.trim() : '';
  if (override) {
    return override;
  }
  const xdg = typeof env.XDG_CONFIG_HOME === 'string' ? env.XDG_CONFIG_HOME.trim() : '';
  return join(xdg || join(homedir(), '.config'), 'docket-sunrise');
}

export function defaultCredentialsPath(env = process.env) {
  const override =
    typeof env.DOCKET_CREDENTIALS_FILE === 'string' ? env.DOCKET_CREDENTIALS_FILE.trim() : '';
  return override || join(defaultConfigDir(env), 'credentials.json');
}

export function defaultStatePath(env = process.env) {
  return join(defaultConfigDir(env), 'state.json');
}

export async function writeSecureJson(filePath, data) {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  await writeFile(tempPath, serialized, { encoding: 'utf8', mode: 0o600 });
  await chmod(tempPath, 0o600);
  await rename(tempPath, filePath);
}

export async function readJsonIfPresent(filePath) {
  try {
    const text = await readFile(filePath, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function fetchJsonOk(url, init, fetchImpl, label) {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    const suffix = bodyText ? `: ${bodyText.slice(0, 200)}` : '';
    throw new Error(`${label} failed with HTTP ${response.status}${suffix}`);
  }
  return response.json();
}

async function fetchFirstMetadata(candidates, fetchImpl, label) {
  let lastError = null;
  for (const candidate of candidates) {
    try {
      return await fetchJsonOk(candidate, { method: 'GET' }, fetchImpl, label);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error(`${label} failed.`);
}

export async function discoverOAuthEndpoints(mcpUrl = DEFAULT_MCP_URL, { fetchImpl = fetch } = {}) {
  const parsed = new URL(mcpUrl);
  const pathSuffix = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  const protectedCandidates = [
    new URL(`/.well-known/oauth-protected-resource${pathSuffix}`, parsed.origin).toString(),
  ];
  if (pathSuffix) {
    protectedCandidates.push(
      new URL('/.well-known/oauth-protected-resource', parsed.origin).toString(),
    );
  }
  const protectedMeta = await fetchFirstMetadata(
    protectedCandidates,
    fetchImpl,
    'OAuth protected-resource discovery',
  );
  const resource =
    typeof protectedMeta?.resource === 'string' && protectedMeta.resource
      ? protectedMeta.resource
      : mcpUrl;
  const authServer = Array.isArray(protectedMeta?.authorization_servers)
    ? protectedMeta.authorization_servers[0]
    : '';
  if (typeof authServer !== 'string' || !authServer) {
    throw new Error('Docket protected-resource metadata did not list an authorization server.');
  }
  const asParsed = new URL(authServer);
  const asPath = asParsed.pathname === '/' ? '' : asParsed.pathname.replace(/\/+$/, '');
  const asCandidates = [`${authServer.replace(/\/+$/, '')}/.well-known/oauth-authorization-server`];
  if (asPath) {
    asCandidates.push(
      new URL(`/.well-known/oauth-authorization-server${asPath}`, asParsed.origin).toString(),
    );
  }
  const asMeta = await fetchFirstMetadata(
    asCandidates,
    fetchImpl,
    'OAuth authorization-server discovery',
  );
  for (const key of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
    if (typeof asMeta?.[key] !== 'string' || !asMeta[key]) {
      throw new Error(`OAuth metadata is missing ${key}.`);
    }
  }
  return {
    resource,
    issuer: typeof asMeta.issuer === 'string' ? asMeta.issuer : authServer,
    authorizationEndpoint: asMeta.authorization_endpoint,
    tokenEndpoint: asMeta.token_endpoint,
    registrationEndpoint: asMeta.registration_endpoint,
    revocationEndpoint:
      typeof asMeta.revocation_endpoint === 'string' ? asMeta.revocation_endpoint : null,
  };
}

function defaultOpenBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  return new Promise((resolve) => {
    execFile(cmd, [url], () => resolve());
  });
}

function htmlPage(title, message) {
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

function startLoopbackCallbackServer({ expectedState, timeoutMs }) {
  let resolveCallback;
  let rejectCallback;
  let settled = false;
  let timer = null;

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/callback') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
      res.end('Not found');
      return;
    }
    const fail = (message) => {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
      res.end(htmlPage('Docket sign-in failed', message));
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        server.close();
        rejectCallback(new Error(message));
      }
    };
    const params = reqUrl.searchParams;
    for (const key of ['code', 'state', 'error']) {
      if (params.getAll(key).length > 1) {
        fail(`Duplicate "${key}" parameter in OAuth callback.`);
        return;
      }
    }
    const errorCode = params.get('error');
    if (errorCode) {
      const description = params.get('error_description') || errorCode;
      fail(`Authorization server returned an error: ${description}`);
      return;
    }
    const state = params.get('state');
    if (state !== expectedState) {
      fail('OAuth state mismatch. Please retry sign-in.');
      return;
    }
    const code = params.get('code');
    if (!code) {
      fail('OAuth callback did not include an authorization code.');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
    res.end(
      htmlPage(
        'Docket is connected',
        'You can close this tab and return to your terminal or Curfew.',
      ),
    );
    if (!settled) {
      settled = true;
      clearTimeout(timer);
      server.close();
      resolveCallback(code);
    }
  });

  const codePromise = new Promise((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
    timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        reject(new Error('Timed out waiting for Docket sign-in callback.'));
      }
    }, timeoutMs);
    timer.unref?.();
  });

  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Could not determine loopback callback port.'));
        return;
      }
      resolve(address.port);
    });
  });

  const close = () => {
    if (!settled) {
      settled = true;
      clearTimeout(timer);
      server.close();
    }
  };

  return { ready, codePromise, close };
}

export async function loginDocket({
  mcpUrl = DEFAULT_MCP_URL,
  env = process.env,
  openBrowser = defaultOpenBrowser,
  fetchImpl = fetch,
  timeoutMs = 180_000,
  onAuthUrl,
  now = () => Date.now(),
} = {}) {
  const endpoints = await discoverOAuthEndpoints(mcpUrl, { fetchImpl });
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');

  const callbackServer = startLoopbackCallbackServer({ expectedState: state, timeoutMs });
  let port;
  try {
    port = await callbackServer.ready;
    const redirectUri = `http://127.0.0.1:${port}/callback`;

    const registration = await fetchJsonOk(
      endpoints.registrationEndpoint,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Docket Sunrise Plugin for Curfew',
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: DEFAULT_SCOPES,
        }),
      },
      fetchImpl,
      'OAuth client registration',
    );
    const clientId = typeof registration?.client_id === 'string' ? registration.client_id : '';
    const clientSecret =
      typeof registration?.client_secret === 'string' && registration.client_secret
        ? registration.client_secret
        : null;
    if (!clientId) {
      throw new Error('OAuth registration response did not include client_id.');
    }

    const authUrl = new URL(endpoints.authorizationEndpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', DEFAULT_SCOPES);
    authUrl.searchParams.set('resource', endpoints.resource);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    const authUrlString = authUrl.toString();
    onAuthUrl?.(authUrlString);
    if (openBrowser !== false && typeof openBrowser === 'function') {
      await openBrowser(authUrlString);
    }

    const code = await callbackServer.codePromise;
    const tokenForm = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource: endpoints.resource,
    });
    if (clientSecret) {
      tokenForm.set('client_secret', clientSecret);
    }

    const tokenJson = await fetchJsonOk(
      endpoints.tokenEndpoint,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: tokenForm.toString(),
      },
      fetchImpl,
      'OAuth token exchange',
    );
    if (typeof tokenJson?.access_token !== 'string' || !tokenJson.access_token) {
      throw new Error('OAuth token response did not include access_token.');
    }

    const expiresInSeconds = Number(tokenJson.expires_in);
    const expiresAtMs =
      now() +
      (Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 900) * 1000;
    const credentials = {
      schemaVersion: CREDENTIALS_SCHEMA_VERSION,
      mcpUrl,
      resource: endpoints.resource,
      tokenEndpoint: endpoints.tokenEndpoint,
      revocationEndpoint: endpoints.revocationEndpoint,
      clientId,
      clientSecret,
      accessToken: tokenJson.access_token,
      refreshToken:
        typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token
          ? tokenJson.refresh_token
          : null,
      expiresAt: new Date(expiresAtMs).toISOString(),
      scope: typeof tokenJson.scope === 'string' ? tokenJson.scope : DEFAULT_SCOPES,
    };
    const credentialsPath = defaultCredentialsPath(env);
    await writeSecureJson(credentialsPath, credentials);
    return { credentialsPath, expiresAt: credentials.expiresAt, scope: credentials.scope };
  } catch (error) {
    callbackServer.close();
    throw error;
  }
}

export async function refreshStoredCredentials({
  credentials,
  credentialsPath,
  mcpUrl = DEFAULT_MCP_URL,
  fetchImpl = fetch,
  now = () => Date.now(),
}) {
  if (!credentials?.refreshToken) {
    throw new Error('Docket session expired. Run "node gate.mjs login" to sign in again.');
  }
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: credentials.clientId,
    refresh_token: credentials.refreshToken,
    resource: credentials.resource || mcpUrl,
  });
  if (credentials.clientSecret) {
    form.set('client_secret', credentials.clientSecret);
  }
  const tokenJson = await fetchJsonOk(
    credentials.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    fetchImpl,
    'OAuth token refresh',
  );
  if (typeof tokenJson?.access_token !== 'string' || !tokenJson.access_token) {
    throw new Error('OAuth refresh response did not include access_token.');
  }
  const expiresInSeconds = Number(tokenJson.expires_in);
  const expiresAtMs =
    now() +
    (Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 900) * 1000;
  const updated = {
    ...credentials,
    accessToken: tokenJson.access_token,
    refreshToken:
      typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token
        ? tokenJson.refresh_token
        : credentials.refreshToken,
    expiresAt: new Date(expiresAtMs).toISOString(),
    scope: typeof tokenJson.scope === 'string' ? tokenJson.scope : credentials.scope,
  };
  await writeSecureJson(credentialsPath, updated);
  return updated.accessToken;
}

async function sessionFromCredentialsFile({
  credentialsPath,
  credentials,
  mcpUrl,
  fetchImpl,
  now,
}) {
  let active = credentials;
  const expiresAtMs = typeof active.expiresAt === 'string' ? Date.parse(active.expiresAt) : NaN;
  const isExpiring = !Number.isFinite(expiresAtMs) || expiresAtMs - now() <= REFRESH_SKEW_MS;
  let accessToken = active.accessToken;
  if (isExpiring && active.refreshToken) {
    accessToken = await refreshStoredCredentials({
      credentials: active,
      credentialsPath,
      mcpUrl,
      fetchImpl,
      now,
    });
    active = (await readJsonIfPresent(credentialsPath)) || { ...active, accessToken };
  }
  const refresh = active.refreshToken
    ? () =>
        refreshStoredCredentials({
          credentials: active,
          credentialsPath,
          mcpUrl,
          fetchImpl,
          now,
        })
    : null;
  return {
    accessToken,
    source: 'credentials',
    credentialsPath,
    expiresAt: active.expiresAt || null,
    scope: active.scope || null,
    refresh,
  };
}

export async function resolveAccessTokenSession({
  env = process.env,
  mcpUrl = DEFAULT_MCP_URL,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const inline = typeof env.DOCKET_ACCESS_TOKEN === 'string' ? env.DOCKET_ACCESS_TOKEN.trim() : '';
  if (inline) {
    return { accessToken: inline, source: 'env', credentialsPath: null, refresh: null };
  }

  const tokenFile = typeof env.DOCKET_TOKEN_FILE === 'string' ? env.DOCKET_TOKEN_FILE.trim() : '';
  if (tokenFile) {
    const content = (await readFile(tokenFile, 'utf8')).trim();
    if (!content) {
      throw new Error(`DOCKET_TOKEN_FILE (${tokenFile}) is empty.`);
    }
    try {
      const parsed = JSON.parse(content);
      if (parsed?.schemaVersion === CREDENTIALS_SCHEMA_VERSION) {
        return sessionFromCredentialsFile({
          credentialsPath: tokenFile,
          credentials: parsed,
          mcpUrl,
          fetchImpl,
          now,
        });
      }
    } catch {
      // Plain bearer token file rather than JSON credentials.
    }
    return {
      accessToken: content,
      source: 'token-file',
      credentialsPath: tokenFile,
      refresh: null,
    };
  }

  const credentialsPath = defaultCredentialsPath(env);
  const stored = await readJsonIfPresent(credentialsPath);
  if (!stored || stored.schemaVersion !== CREDENTIALS_SCHEMA_VERSION) {
    throw new Error('Docket is not signed in. Run "node gate.mjs login" to connect Docket.');
  }
  return sessionFromCredentialsFile({
    credentialsPath,
    credentials: stored,
    mcpUrl,
    fetchImpl,
    now,
  });
}

export async function logoutDocket({ env = process.env, fetchImpl = fetch } = {}) {
  const credentialsPath = defaultCredentialsPath(env);
  const statePath = defaultStatePath(env);
  const stored = await readJsonIfPresent(credentialsPath);
  if (stored?.revocationEndpoint && stored?.refreshToken && stored?.clientId) {
    const form = new URLSearchParams({
      token: stored.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: stored.clientId,
    });
    if (stored.clientSecret) {
      form.set('client_secret', stored.clientSecret);
    }
    await fetchImpl(stored.revocationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }).catch(() => {});
  }
  await rm(credentialsPath, { force: true });
  await rm(statePath, { force: true });
  return { credentialsPath, statePath };
}
