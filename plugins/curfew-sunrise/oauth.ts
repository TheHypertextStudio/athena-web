import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  computeExpiresAtIso,
  defaultOpenBrowser,
  fetchAuthorizationServerMetadata,
  fetchProtectedResourceMetadata,
  fetchRecordOk,
  firstStringEntry,
  isRecord,
  nonEmpty,
  requireMetadataString,
  revokeRefreshToken,
  startLoopbackCallbackServer,
} from './oauth-http.ts';
import type { FetchLike } from './oauth-http.ts';

export { isRecord } from './oauth-http.ts';
export type { FetchLike } from './oauth-http.ts';

export const DEFAULT_MCP_URL = 'https://api.clearthedocket.com/mcp';
export const DEFAULT_WEB_URL = 'https://app.clearthedocket.com';
export const DEFAULT_SCOPES = 'work:read work:write offline_access';
export const CREDENTIALS_SCHEMA_VERSION = 'docket-sunrise-credentials/1';
const REFRESH_SKEW_MS = 60_000;

export type BrowserOpener = (url: string) => Promise<void> | void;

export interface OAuthEndpoints {
  readonly resource: string;
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  readonly revocationEndpoint: string | null;
}

export interface StoredCredentials {
  readonly schemaVersion: typeof CREDENTIALS_SCHEMA_VERSION;
  readonly mcpUrl: string;
  readonly resource: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint: string | null;
  readonly clientId: string;
  readonly clientSecret: string | null;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: string;
  readonly scope: string;
}

export interface DiscoverOAuthOptions {
  readonly fetchImpl?: FetchLike;
}

export interface LoginDocketOptions {
  readonly mcpUrl?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly openBrowser?: BrowserOpener | false;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly onAuthUrl?: (url: string) => void;
  readonly now?: () => number;
}

export interface LoginDocketResult {
  readonly credentialsPath: string;
  readonly expiresAt: string;
  readonly scope: string;
}

export interface RefreshCredentialsInput {
  readonly credentials: StoredCredentials;
  readonly credentialsPath: string;
  readonly mcpUrl?: string;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
}

export interface ResolveTokenOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly mcpUrl?: string;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
}

export interface AccessTokenSession {
  readonly accessToken: string;
  readonly source: 'env' | 'token-file' | 'credentials';
  readonly credentialsPath: string | null;
  readonly expiresAt?: string | null;
  readonly scope?: string | null;
  readonly refresh: (() => Promise<string>) | null;
}

export interface LogoutDocketOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: FetchLike;
}

export interface LogoutDocketResult {
  readonly credentialsPath: string;
  readonly statePath: string;
}

export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = nonEmpty(env['DOCKET_SUNRISE_CONFIG_DIR']);
  if (override !== null) {
    return override;
  }
  const xdg = nonEmpty(env['XDG_CONFIG_HOME']);
  return join(xdg ?? join(homedir(), '.config'), 'docket-sunrise');
}

export function defaultCredentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  return (
    nonEmpty(env['DOCKET_CREDENTIALS_FILE']) ?? join(defaultConfigDir(env), 'credentials.json')
  );
}

export function defaultStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(defaultConfigDir(env), 'state.json');
}

export async function writeSecureJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(tempPath, 0o600);
  await rename(tempPath, filePath);
}

export async function readJsonIfPresent(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch (error: unknown) {
    if (isNodeErrorWithCode(error, 'ENOENT')) {
      return null;
    }
    throw error;
  }
}

export async function discoverOAuthEndpoints(
  mcpUrl: string = DEFAULT_MCP_URL,
  options: DiscoverOAuthOptions = {},
): Promise<OAuthEndpoints> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const protectedMeta = await fetchProtectedResourceMetadata(mcpUrl, fetchImpl);
  const resource = nonEmpty(protectedMeta['resource']) ?? mcpUrl;
  const authServer = firstStringEntry(protectedMeta['authorization_servers']);
  if (authServer === null) {
    throw new Error('Docket protected-resource metadata did not list an authorization server.');
  }
  const asMeta = await fetchAuthorizationServerMetadata(authServer, fetchImpl);
  return {
    resource,
    issuer: nonEmpty(asMeta['issuer']) ?? authServer,
    authorizationEndpoint: requireMetadataString(asMeta, 'authorization_endpoint'),
    tokenEndpoint: requireMetadataString(asMeta, 'token_endpoint'),
    registrationEndpoint: requireMetadataString(asMeta, 'registration_endpoint'),
    revocationEndpoint: nonEmpty(asMeta['revocation_endpoint']),
  };
}

export async function loginDocket(options: LoginDocketOptions = {}): Promise<LoginDocketResult> {
  const mcpUrl = options.mcpUrl ?? DEFAULT_MCP_URL;
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const now = options.now ?? (() => Date.now());
  const openBrowser = options.openBrowser ?? defaultOpenBrowser;

  const endpoints = await discoverOAuthEndpoints(mcpUrl, { fetchImpl });
  const pkce = createPkceState();
  const callbackServer = startLoopbackCallbackServer({ expectedState: pkce.state, timeoutMs });
  try {
    const port = await callbackServer.ready;
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const client = await registerLoopbackClient({
      registrationEndpoint: endpoints.registrationEndpoint,
      redirectUri,
      fetchImpl,
    });
    const authUrlString = buildAuthorizationUrl({
      endpoints,
      clientId: client.clientId,
      redirectUri,
      pkce,
    });
    options.onAuthUrl?.(authUrlString);
    if (openBrowser !== false) {
      await openBrowser(authUrlString);
    }
    const code = await callbackServer.codePromise;
    const tokenJson = await exchangeAuthorizationCode({
      endpoints,
      client,
      code,
      redirectUri,
      verifier: pkce.verifier,
      fetchImpl,
    });
    const credentials = buildStoredCredentials({ mcpUrl, endpoints, client, tokenJson, now });
    const credentialsPath = defaultCredentialsPath(env);
    await writeSecureJson(credentialsPath, credentials);
    return { credentialsPath, expiresAt: credentials.expiresAt, scope: credentials.scope };
  } catch (error: unknown) {
    callbackServer.close();
    throw error;
  }
}

export async function refreshStoredCredentials(input: RefreshCredentialsInput): Promise<string> {
  const { credentials, credentialsPath } = input;
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? (() => Date.now());
  const mcpUrl = input.mcpUrl ?? DEFAULT_MCP_URL;
  if (credentials.refreshToken === null) {
    throw new Error('Docket session expired. Run "node gate.ts login" to sign in again.');
  }
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: credentials.clientId,
    refresh_token: credentials.refreshToken,
    resource: credentials.resource || mcpUrl,
  });
  if (credentials.clientSecret !== null) {
    form.set('client_secret', credentials.clientSecret);
  }
  const tokenJson = await fetchRecordOk(
    credentials.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    fetchImpl,
    'OAuth token refresh',
  );
  const accessToken = nonEmpty(tokenJson['access_token']);
  if (accessToken === null) {
    throw new Error('OAuth refresh response did not include access_token.');
  }
  const updated: StoredCredentials = {
    ...credentials,
    accessToken,
    refreshToken: nonEmpty(tokenJson['refresh_token']) ?? credentials.refreshToken,
    expiresAt: computeExpiresAtIso(tokenJson['expires_in'], now),
    scope: nonEmpty(tokenJson['scope']) ?? credentials.scope,
  };
  await writeSecureJson(credentialsPath, updated);
  return updated.accessToken;
}

export async function resolveAccessTokenSession(
  options: ResolveTokenOptions = {},
): Promise<AccessTokenSession> {
  const env = options.env ?? process.env;
  const mcpUrl = options.mcpUrl ?? DEFAULT_MCP_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());

  const inline = nonEmpty(env['DOCKET_ACCESS_TOKEN']);
  if (inline !== null) {
    return { accessToken: inline, source: 'env', credentialsPath: null, refresh: null };
  }
  const tokenFile = nonEmpty(env['DOCKET_TOKEN_FILE']);
  if (tokenFile !== null) {
    return resolveTokenFileSession({ tokenFile, mcpUrl, fetchImpl, now });
  }
  const credentialsPath = defaultCredentialsPath(env);
  const stored = await readJsonIfPresent(credentialsPath);
  if (!isStoredCredentials(stored)) {
    throw new Error('Docket is not signed in. Run "node gate.ts login" to connect Docket.');
  }
  return sessionFromCredentialsFile({
    credentialsPath,
    credentials: stored,
    mcpUrl,
    fetchImpl,
    now,
  });
}

export async function logoutDocket(options: LogoutDocketOptions = {}): Promise<LogoutDocketResult> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const credentialsPath = defaultCredentialsPath(env);
  const statePath = defaultStatePath(env);
  const stored = await readJsonIfPresent(credentialsPath);
  if (isStoredCredentials(stored)) {
    await revokeRefreshToken(stored, fetchImpl);
  }
  await rm(credentialsPath, { force: true });
  await rm(statePath, { force: true });
  return { credentialsPath, statePath };
}

interface PkceState {
  readonly verifier: string;
  readonly challenge: string;
  readonly state: string;
}

interface RegisteredClient {
  readonly clientId: string;
  readonly clientSecret: string | null;
}

interface RegisterClientInput {
  readonly registrationEndpoint: string;
  readonly redirectUri: string;
  readonly fetchImpl: FetchLike;
}

interface BuildAuthUrlInput {
  readonly endpoints: OAuthEndpoints;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly pkce: PkceState;
}

interface ExchangeCodeInput {
  readonly endpoints: OAuthEndpoints;
  readonly client: RegisteredClient;
  readonly code: string;
  readonly redirectUri: string;
  readonly verifier: string;
  readonly fetchImpl: FetchLike;
}

interface BuildCredentialsInput {
  readonly mcpUrl: string;
  readonly endpoints: OAuthEndpoints;
  readonly client: RegisteredClient;
  readonly tokenJson: Record<string, unknown>;
  readonly now: () => number;
}

interface TokenFileSessionInput {
  readonly tokenFile: string;
  readonly mcpUrl: string;
  readonly fetchImpl: FetchLike;
  readonly now: () => number;
}

interface CredentialsFileSessionInput {
  readonly credentialsPath: string;
  readonly credentials: StoredCredentials;
  readonly mcpUrl: string;
  readonly fetchImpl: FetchLike;
  readonly now: () => number;
}

function isNodeErrorWithCode(error: unknown, code: string): boolean {
  return isRecord(error) && error['code'] === code;
}

function isStoredCredentials(value: unknown): value is StoredCredentials {
  return (
    isRecord(value) &&
    value['schemaVersion'] === CREDENTIALS_SCHEMA_VERSION &&
    typeof value['clientId'] === 'string' &&
    typeof value['tokenEndpoint'] === 'string' &&
    typeof value['accessToken'] === 'string'
  );
}

function createPkceState(): PkceState {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  return { verifier, challenge, state };
}

function buildAuthorizationUrl(input: BuildAuthUrlInput): string {
  const authUrl = new URL(input.endpoints.authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', input.clientId);
  authUrl.searchParams.set('redirect_uri', input.redirectUri);
  authUrl.searchParams.set('scope', DEFAULT_SCOPES);
  authUrl.searchParams.set('resource', input.endpoints.resource);
  authUrl.searchParams.set('state', input.pkce.state);
  authUrl.searchParams.set('code_challenge', input.pkce.challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  return authUrl.toString();
}

async function registerLoopbackClient(input: RegisterClientInput): Promise<RegisteredClient> {
  const registration = await fetchRecordOk(
    input.registrationEndpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Docket Sunrise Plugin for Curfew',
        redirect_uris: [input.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: DEFAULT_SCOPES,
      }),
    },
    input.fetchImpl,
    'OAuth client registration',
  );
  const clientId = nonEmpty(registration['client_id']);
  if (clientId === null) {
    throw new Error('OAuth registration response did not include client_id.');
  }
  return { clientId, clientSecret: nonEmpty(registration['client_secret']) };
}

async function exchangeAuthorizationCode(
  input: ExchangeCodeInput,
): Promise<Record<string, unknown>> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: input.client.clientId,
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
    resource: input.endpoints.resource,
  });
  if (input.client.clientSecret !== null) {
    form.set('client_secret', input.client.clientSecret);
  }
  return fetchRecordOk(
    input.endpoints.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    input.fetchImpl,
    'OAuth token exchange',
  );
}

function buildStoredCredentials(input: BuildCredentialsInput): StoredCredentials {
  const accessToken = nonEmpty(input.tokenJson['access_token']);
  if (accessToken === null) {
    throw new Error('OAuth token response did not include access_token.');
  }
  return {
    schemaVersion: CREDENTIALS_SCHEMA_VERSION,
    mcpUrl: input.mcpUrl,
    resource: input.endpoints.resource,
    tokenEndpoint: input.endpoints.tokenEndpoint,
    revocationEndpoint: input.endpoints.revocationEndpoint,
    clientId: input.client.clientId,
    clientSecret: input.client.clientSecret,
    accessToken,
    refreshToken: nonEmpty(input.tokenJson['refresh_token']),
    expiresAt: computeExpiresAtIso(input.tokenJson['expires_in'], input.now),
    scope: nonEmpty(input.tokenJson['scope']) ?? DEFAULT_SCOPES,
  };
}

async function resolveTokenFileSession(input: TokenFileSessionInput): Promise<AccessTokenSession> {
  const content = (await readFile(input.tokenFile, 'utf8')).trim();
  if (content === '') {
    throw new Error(`DOCKET_TOKEN_FILE (${input.tokenFile}) is empty.`);
  }
  try {
    const parsed = JSON.parse(content) as unknown;
    if (isStoredCredentials(parsed)) {
      return await sessionFromCredentialsFile({
        credentialsPath: input.tokenFile,
        credentials: parsed,
        mcpUrl: input.mcpUrl,
        fetchImpl: input.fetchImpl,
        now: input.now,
      });
    }
  } catch {
    // Plain bearer token file rather than JSON credentials.
  }
  return {
    accessToken: content,
    source: 'token-file',
    credentialsPath: input.tokenFile,
    refresh: null,
  };
}

async function sessionFromCredentialsFile(
  input: CredentialsFileSessionInput,
): Promise<AccessTokenSession> {
  let active = input.credentials;
  const expiresAtMs = Date.parse(active.expiresAt);
  const isExpiring = !Number.isFinite(expiresAtMs) || expiresAtMs - input.now() <= REFRESH_SKEW_MS;
  let accessToken = active.accessToken;
  if (isExpiring && active.refreshToken !== null) {
    accessToken = await refreshStoredCredentials({
      credentials: active,
      credentialsPath: input.credentialsPath,
      mcpUrl: input.mcpUrl,
      fetchImpl: input.fetchImpl,
      now: input.now,
    });
    const reloaded = await readJsonIfPresent(input.credentialsPath);
    active = isStoredCredentials(reloaded) ? reloaded : { ...active, accessToken };
  }
  const refresh =
    active.refreshToken === null
      ? null
      : () =>
          refreshStoredCredentials({
            credentials: active,
            credentialsPath: input.credentialsPath,
            mcpUrl: input.mcpUrl,
            fetchImpl: input.fetchImpl,
            now: input.now,
          });
  return {
    accessToken,
    source: 'credentials',
    credentialsPath: input.credentialsPath,
    expiresAt: active.expiresAt,
    scope: active.scope,
    refresh,
  };
}
