/**
 * @fileoverview Zero-dependency RFC 8417 Security Event Token (SET) verifier,
 * RFC 8935 push webhook handler, idempotent control-plane stream reconciler,
 * and identity provider profiles (starting with Google Cross-Account Protection / RISC).
 *
 * Designed for Cloudflare Workers and Node.js 22+ using only Web Crypto
 * (`crypto.subtle`) and the standard Fetch API.
 */

/**
 * Canonical webhook route prefix for identity-provider push deliveries
 * (`POST /webhooks/security-events/:provider`).
 */
export const SECURITY_EVENTS_WEBHOOK_BASE_PATH = '/webhooks/security-events' as const;

/** Maximum accepted Security Event Token request body size in bytes (64 KiB). */
export const SECURITY_EVENTS_MAX_BODY_BYTES = 64 * 1024;

/** Default retention window for `(provider_id, jti)` deduplication records (30 days in ms). */
export const SECURITY_EVENTS_DEFAULT_DEDUP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Provider identifier for Google Cross-Account Protection (RISC). */
export const GOOGLE_RISC_PROVIDER_ID = 'google' as const;

/** Google Cross-Account Protection (RISC) OpenID discovery document URL. */
export const GOOGLE_RISC_DISCOVERY_URL =
  'https://accounts.google.com/.well-known/risc-configuration' as const;

/** Default issuer identifier for Google RISC tokens. */
export const GOOGLE_RISC_DEFAULT_ISSUER = 'https://accounts.google.com' as const;

/** Default Google public signing-key set (JWKS) URL. */
export const GOOGLE_RISC_DEFAULT_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs' as const;

/** All seven OpenID RISC / OAuth event type URIs delivered by Google Cross-Account Protection. */
export const GOOGLE_RISC_EVENT_TYPES = Object.freeze({
  SESSIONS_REVOKED: 'https://schemas.openid.net/secevent/risc/event-type/sessions-revoked',
  TOKENS_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/tokens-revoked',
  TOKEN_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/token-revoked',
  ACCOUNT_DISABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-disabled',
  ACCOUNT_ENABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-enabled',
  ACCOUNT_CREDENTIAL_CHANGE_REQUIRED:
    'https://schemas.openid.net/secevent/risc/event-type/account-credential-change-required',
  VERIFICATION: 'https://schemas.openid.net/secevent/risc/event-type/verification',
} as const);

/** Union of Google RISC event type URIs. */
export type GoogleRiscEventType =
  (typeof GOOGLE_RISC_EVENT_TYPES)[keyof typeof GOOGLE_RISC_EVENT_TYPES];

/** Ordered list of all Google RISC event type URIs for stream subscription. */
export const GOOGLE_RISC_ALL_EVENT_TYPES: readonly GoogleRiscEventType[] = Object.freeze(
  Object.values(GOOGLE_RISC_EVENT_TYPES),
);

/** Asymmetric JWS signature algorithms supported by `SecurityEventTokenVerifier`. */
export type SecurityEventAlgorithm = 'RS256' | 'PS256' | 'ES256';

/** Subject identifier carried by individual OAuth token revocation events. */
export interface SecurityEventTokenSubject {
  /** Token kind, such as `refresh_token`. */
  tokenType: string;
  /** Matching algorithm, such as `prefix` or `hash_base64_sha512_sha512`. */
  tokenIdentifierAlg: string;
  /** Token prefix or encoded digest provided by the identity provider. */
  token: string;
}

/** Provider-agnostic security event action normalized from a verified SET payload. */
export type SecurityEvent =
  | { action: 'sessions_revoked'; eventType: string; subject: string }
  | { action: 'tokens_revoked'; eventType: string; subject: string }
  | { action: 'token_revoked'; eventType: string; tokenSubject: SecurityEventTokenSubject }
  | { action: 'account_disabled'; eventType: string; subject: string; reason?: string }
  | { action: 'account_enabled'; eventType: string; subject: string }
  | { action: 'credential_change_required'; eventType: string; subject: string }
  | { action: 'verification'; eventType: string; state?: string }
  | { action: 'unknown'; eventType: string; raw: Record<string, unknown> };

/**
 * Provider-specific configuration profile plugged into `SecurityEventTokenVerifier`
 * and `handleSecurityEventRequest`.
 */
export interface SecurityEventProviderProfile {
  /** Stable provider key matching the `:provider` route segment and database `provider_id`. */
  providerId: string;
  /** Optional discovery endpoint returning `{ issuer, jwks_uri }`. */
  discoveryUrl?: string;
  /** Fallback or static issuer identifier when discovery is omitted or unavailable. */
  defaultIssuer: string;
  /** Fallback or static JWKS URL when discovery is omitted or unavailable. */
  defaultJwksUrl: string;
  /** Additional issuer strings accepted after trailing-slash normalization. */
  acceptedIssuers?: string[];
  /** Asymmetric JWS algorithms accepted for this provider (defaults to `['RS256']`). */
  allowedAlgorithms?: SecurityEventAlgorithm[];
  /** Whether to reject tokens whose `exp` claim is in the past (defaults to `false` per RFC 8417/RISC). */
  enforceExpiration?: boolean;
  /** Translate the raw SET `events` object into normalized `SecurityEvent` actions. */
  parseEvents(eventsObj: Record<string, unknown>, acceptedIssuers: Set<string>): SecurityEvent[];
  /** Optional constant-time matcher for `token_revoked` events. */
  matchRevokedToken?(
    storedRefreshToken: string,
    tokenSubject: SecurityEventTokenSubject,
  ): Promise<boolean>;
}

/** Verified claims and normalized events decoded from an incoming Security Event Token. */
export interface VerifiedSecurityEventToken {
  providerId: string;
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  events: SecurityEvent[];
}

/** Construction options for `SecurityEventTokenVerifier`. */
export interface SecurityEventTokenVerifierOptions {
  profile: SecurityEventProviderProfile;
  /** Allowed `aud` client IDs for this product and provider. */
  audiences: string[];
  /** Custom `fetch` implementation for testing or proxying. */
  fetchImpl?: typeof fetch;
  /** Discovery and JWKS cache TTL in milliseconds (defaults to 1 hour). */
  cacheTtlMs?: number;
  /** Minimum interval between forced unknown-`kid` JWKS refreshes in milliseconds (defaults to 30 seconds). */
  minRefreshIntervalMs?: number;
  /** Clock function returning epoch milliseconds (defaults to `Date.now`). */
  now?: () => number;
}

/** Minimal metadata persisted for bounded `(provider_id, jti)` deduplication. */
export interface SecurityEventDedupRecord {
  providerId: string;
  jti: string;
  eventTypes: string[];
  receivedAtMs: number;
  expiresAtMs: number;
}

/** Persistence adapter for atomic `(provider_id, jti)` deduplication. */
export interface SecurityEventDedupStore {
  /**
   * Atomically claim `(providerId, jti)`. Return `true` on first delivery,
   * or `false` if this event was already processed.
   */
  claimEvent(record: SecurityEventDedupRecord): Promise<boolean>;
}

/** Context passed to subject-addressed security event handlers. */
export interface SecurityEventSubjectContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  /** Immutable external provider subject identifier (for example Google `sub`). */
  subject: string;
}

/** Context passed to `onAccountDisabled` handlers. */
export interface SecurityEventAccountDisabledContext extends SecurityEventSubjectContext {
  /** Provider-supplied disable reason (for example `hijacking` or `bulk-account`). */
  reason?: string;
}

/** Context passed to `onTokenRevoked` handlers. */
export interface SecurityEventTokenRevokedContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  tokenSubject: SecurityEventTokenSubject;
  /** Provider-specific constant-time token matcher for comparing stored refresh tokens. */
  matchToken(storedRefreshToken: string, tokenSubject: SecurityEventTokenSubject): Promise<boolean>;
}

/** Context passed to `onVerification` handlers. */
export interface SecurityEventVerificationContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  state?: string;
}

/** Product-level side-effect callbacks invoked after SET verification and deduplication. */
export interface SecurityEventHandlers {
  onSessionsRevoked(ctx: SecurityEventSubjectContext): Promise<void>;
  onTokensRevoked(ctx: SecurityEventSubjectContext): Promise<void>;
  onTokenRevoked(ctx: SecurityEventTokenRevokedContext): Promise<void>;
  onAccountDisabled(ctx: SecurityEventAccountDisabledContext): Promise<void>;
  onAccountEnabled(ctx: SecurityEventSubjectContext): Promise<void>;
  onCredentialChangeRequired(ctx: SecurityEventSubjectContext): Promise<void>;
  onVerification?(ctx: SecurityEventVerificationContext): Promise<void>;
}

/** Options for `handleSecurityEventRequest`. */
export interface HandleSecurityEventRequestOptions {
  profile: SecurityEventProviderProfile;
  audiences: string[];
  /** Optional shared verifier instance to reuse discovery and JWKS caches across requests. */
  verifier?: SecurityEventTokenVerifier;
  verifierOptions?: Omit<SecurityEventTokenVerifierOptions, 'profile' | 'audiences'>;
  dedupStore?: SecurityEventDedupStore;
  dedupTtlMs?: number;
  maxBodyBytes?: number;
  handlers: SecurityEventHandlers;
  now?: () => number;
}

/** Options for the `createGoogleRiscVerifier` convenience helper. */
export interface CreateGoogleRiscVerifierOptions extends Omit<
  SecurityEventTokenVerifierOptions,
  'profile'
> {
  profileOverrides?: Partial<SecurityEventProviderProfile>;
}

/** Options for the `handleGoogleRiscRequest` convenience helper. */
export interface HandleGoogleRiscRequestOptions extends Omit<
  HandleSecurityEventRequestOptions,
  'profile'
> {
  profileOverrides?: Partial<SecurityEventProviderProfile>;
}

/** Observed lifecycle state of a remote security-event stream. */
export type SecurityEventStreamStatus = 'enabled' | 'disabled' | 'unconfigured' | 'unknown';

/** Observed remote stream configuration returned by a `SecurityEventStreamAdapter`. */
export interface SecurityEventStreamConfig {
  deliveryMethod: string;
  endpointUrl: string | null;
  eventsRequested: string[];
  eventsDelivered?: string[];
  status: SecurityEventStreamStatus;
  statusReason?: string | null;
  /** ISO-8601 timestamp when this state was observed. */
  checkedAt: string;
}

/** Declarative target state for an idempotent security-event stream switch. */
export interface DesiredSecurityEventStreamState {
  enabled: boolean;
  endpointUrl: string;
  eventsRequested: readonly string[];
  deliveryMethod?: string;
  /** Optional audit reason recorded on remote status changes. */
  reason?: string;
}

/** Structured diff between observed remote stream state and desired stream state. */
export interface SecurityEventStreamDrift {
  endpointMismatch: boolean;
  deliveryMethodMismatch: boolean;
  missingEvents: string[];
  extraEvents: string[];
  statusMismatch: boolean;
  /** `true` when at least one remote mutation is required to converge to desired state. */
  hasDrift: boolean;
}

/** Provider-agnostic control-plane adapter for reading and mutating a transmitter's stream. */
export interface SecurityEventStreamAdapter {
  readonly providerId: string;
  /** Read current stream config and status, returning `null` if no stream exists yet. */
  readStream(): Promise<SecurityEventStreamConfig | null>;
  /** Update the transmitter's push delivery endpoint and subscribed event list. */
  updateConfig(input: {
    deliveryMethod: string;
    endpointUrl: string;
    eventsRequested: string[];
  }): Promise<void>;
  /** Enable or disable stream delivery on the transmitter. */
  updateStatus(input: { status: 'enabled' | 'disabled'; reason?: string }): Promise<void>;
  /** Optional verification trigger that asks the transmitter to send a verification SET. */
  verify?(input: { state: string }): Promise<{ state: string; sentAt: string }>;
}

/** Mutation step performed during `reconcileSecurityEventStream`. */
export type SecurityEventStreamReconcileAction = 'updated_config' | 'enabled' | 'disabled';

/** Result of an idempotent `reconcileSecurityEventStream` call. */
export interface ReconcileSecurityEventStreamResult {
  providerId: string;
  /** `false` when the remote stream already matched `desired` and zero mutations ran. */
  changed: boolean;
  actions: SecurityEventStreamReconcileAction[];
  desired: {
    enabled: boolean;
    endpointUrl: string;
    eventsRequested: string[];
  };
  stream: SecurityEventStreamConfig;
  drift: SecurityEventStreamDrift;
}

/** Validated declarative switch request body (`PUT`). */
export interface StreamSwitchPayload {
  enabled: boolean;
  reason?: string;
}

/** Minimal fields required from a Google service-account JSON key. */
export interface GoogleServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Options for `mintGoogleRiscAccessToken`. */
export interface MintGoogleRiscAccessTokenOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  scopes?: readonly string[];
}

/** Options for `createGoogleRiscStreamAdapter`. */
export interface CreateGoogleRiscStreamAdapterOptions {
  getAccessToken: () => Promise<string> | string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  endpoints?: Partial<typeof GOOGLE_RISC_API_ENDPOINTS>;
}

/** Options for `reconcileGoogleRiscStream`. */
export interface ReconcileGoogleRiscStreamOptions extends CreateGoogleRiscStreamAdapterOptions {
  enabled: boolean;
  endpointUrl: string;
  eventsRequested?: readonly string[];
  reason?: string;
}

interface AlgorithmSpec {
  // Derive from crypto.subtle so this file typechecks cleanly under both DOM and @cloudflare/workers-types.
  importParams: Parameters<typeof crypto.subtle.importKey>[2];
  verifyParams: Parameters<typeof crypto.subtle.verify>[0];
  kty: string;
}

// Only asymmetric algorithms are permitted; omitting `none` and `HS*` prevents
// JWT algorithm-confusion attacks where an attacker signs with a public key as HMAC secret.
const ALGORITHM_PARAMS: Readonly<Record<SecurityEventAlgorithm, AlgorithmSpec>> = Object.freeze({
  RS256: {
    importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    verifyParams: { name: 'RSASSA-PKCS1-v1_5' },
    kty: 'RSA',
  },
  PS256: {
    importParams: { name: 'RSA-PSS', hash: 'SHA-256' },
    verifyParams: { name: 'RSA-PSS', saltLength: 32 },
    kty: 'RSA',
  },
  ES256: {
    importParams: { name: 'ECDSA', namedCurve: 'P-256' },
    verifyParams: { name: 'ECDSA', hash: 'SHA-256' },
    kty: 'EC',
  },
});

/**
 * Validation failure raised when a SET fails structural, signature, or claim checks.
 * Serialized as an RFC 8935 §2.3 JSON error payload (`{ err, description }`).
 */
export class SecurityEventValidationError extends Error {
  /** RFC 8935 error code (for example `invalid_request`, `invalid_key`, `authentication_failed`). */
  readonly code: string;
  /** HTTP status code returned to the transmitter (defaults to `400`). */
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'SecurityEventValidationError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Parse comma- or whitespace-separated OAuth client IDs from environment values.
 * Strips common template placeholders so an unconfigured deployment fails closed with 503
 * rather than accidentally accepting a placeholder string as a valid `aud`.
 */
export function parseSecurityEventAudiences(...values: (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(/[\s,]+/)) {
      const trimmed = part.trim();
      if (
        trimmed &&
        !/^(change-?me|replace|placeholder|your[-_])/i.test(trimmed) &&
        !trimmed.startsWith('REPLACE_WITH_')
      ) {
        seen.add(trimmed);
      }
    }
  }
  return Array.from(seen);
}

// Google's discovery document returns `https://accounts.google.com` without a trailing slash,
// while Google's RISC documentation and some tokens include a trailing slash. Normalizing
// trailing slashes avoids false rejections without broadening the issuer host.
function normalizeIssuer(issuer: unknown): string {
  return typeof issuer === 'string' ? issuer.trim().replace(/\/+$/, '') : '';
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new SecurityEventValidationError('invalid_request', 'Invalid base64url encoding in SET.');
  }
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

// Constant-time comparison avoids leaking prefix match length when comparing
// double-SHA-512 refresh-token digests from `token-revoked` events.
function timingSafeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function decodeJsonSegment(segment: string, label: string): Record<string, unknown> {
  try {
    const bytes = base64UrlToBytes(segment);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isRecord(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof SecurityEventValidationError) throw err;
    throw new SecurityEventValidationError('invalid_request', `Malformed SET ${label}.`);
  }
}

// Resolve subjects strictly by immutable provider `sub` (never by email alone,
// matching Hypertext Studio account-linking rules).
function extractSubjectId(subject: unknown, acceptedIssuers: Set<string>): string | null {
  if (!isRecord(subject)) return null;
  const sub = typeof subject['sub'] === 'string' ? subject['sub'].trim() : '';
  if (!sub) return null;
  const subjectType = subject['subject_type'];
  if (subjectType === 'iss-sub' || subjectType === undefined) {
    if (typeof subject['iss'] === 'string' && acceptedIssuers.size > 0) {
      if (!acceptedIssuers.has(normalizeIssuer(subject['iss']))) return null;
    }
  }
  return sub;
}

function extractTokenSubject(subject: unknown): SecurityEventTokenSubject | null {
  if (!isRecord(subject)) return null;
  if (
    typeof subject['token_type'] !== 'string' ||
    typeof subject['token_identifier_alg'] !== 'string' ||
    typeof subject['token'] !== 'string' ||
    !subject['token'].trim()
  ) {
    return null;
  }
  return {
    tokenType: subject['token_type'],
    tokenIdentifierAlg: subject['token_identifier_alg'],
    token: subject['token'],
  };
}

/**
 * Translate a Google RISC `events` claim into normalized provider-agnostic `SecurityEvent` actions.
 */
export function parseGoogleRiscEvents(
  eventsObj: Record<string, unknown>,
  acceptedIssuers: Set<string> = new Set(['https://accounts.google.com', 'accounts.google.com']),
): SecurityEvent[] {
  const entries = Object.entries(eventsObj);
  const parsed: SecurityEvent[] = [];
  for (const [eventType, rawDetail] of entries) {
    const detail = isRecord(rawDetail) ? rawDetail : {};
    switch (eventType) {
      case GOOGLE_RISC_EVENT_TYPES.VERIFICATION:
        parsed.push(
          typeof detail['state'] === 'string'
            ? { action: 'verification', eventType, state: detail['state'] }
            : { action: 'verification', eventType },
        );
        break;
      case GOOGLE_RISC_EVENT_TYPES.SESSIONS_REVOKED: {
        const subject = extractSubjectId(detail['subject'], acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push({ action: 'sessions_revoked', eventType, subject });
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.TOKENS_REVOKED: {
        const subject = extractSubjectId(detail['subject'], acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push({ action: 'tokens_revoked', eventType, subject });
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.TOKEN_REVOKED: {
        const tokenSubject = extractTokenSubject(detail['subject']);
        if (!tokenSubject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing token subject for ${eventType}.`,
          );
        }
        parsed.push({ action: 'token_revoked', eventType, tokenSubject });
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.ACCOUNT_DISABLED: {
        const subject = extractSubjectId(detail['subject'], acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push(
          typeof detail['reason'] === 'string'
            ? { action: 'account_disabled', eventType, subject, reason: detail['reason'] }
            : { action: 'account_disabled', eventType, subject },
        );
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.ACCOUNT_ENABLED: {
        const subject = extractSubjectId(detail['subject'], acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push({ action: 'account_enabled', eventType, subject });
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.ACCOUNT_CREDENTIAL_CHANGE_REQUIRED: {
        const subject = extractSubjectId(detail['subject'], acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push({ action: 'credential_change_required', eventType, subject });
        break;
      }
      default:
        parsed.push({ action: 'unknown', eventType, raw: detail });
        break;
    }
  }
  return parsed;
}

/**
 * Match a stored Google OAuth refresh token against a Google RISC `token-revoked` subject.
 * Google specifies two algorithms: `prefix` (first 16 characters of the refresh token) and
 * `hash_base64_sha512_sha512` (base64-encoded SHA-512 of SHA-512 of the UTF-8 token).
 */
export async function matchGoogleRevokedToken(
  storedRefreshToken: string,
  tokenSubject: SecurityEventTokenSubject,
): Promise<boolean> {
  if (!storedRefreshToken || !tokenSubject) return false;
  if (tokenSubject.tokenType !== 'refresh_token') return false;
  if (tokenSubject.tokenIdentifierAlg === 'prefix') {
    // Require at least 16 characters so a malformed short prefix cannot match unrelated tokens.
    return storedRefreshToken.startsWith(tokenSubject.token) && tokenSubject.token.length >= 16;
  }
  if (tokenSubject.tokenIdentifierAlg === 'hash_base64_sha512_sha512') {
    const first = await crypto.subtle.digest(
      'SHA-512',
      new TextEncoder().encode(storedRefreshToken),
    );
    const second = await crypto.subtle.digest('SHA-512', first);
    const computed = bytesToBase64(new Uint8Array(second));
    return timingSafeStringEqual(computed, tokenSubject.token);
  }
  return false;
}

/**
 * Build the Google Cross-Account Protection (RISC) provider profile for `SecurityEventTokenVerifier`.
 */
export function createGoogleRiscProfile(
  overrides: Partial<SecurityEventProviderProfile> = {},
): SecurityEventProviderProfile {
  return {
    providerId: GOOGLE_RISC_PROVIDER_ID,
    discoveryUrl: GOOGLE_RISC_DISCOVERY_URL,
    defaultIssuer: GOOGLE_RISC_DEFAULT_ISSUER,
    defaultJwksUrl: GOOGLE_RISC_DEFAULT_JWKS_URL,
    acceptedIssuers: ['https://accounts.google.com', 'accounts.google.com'],
    allowedAlgorithms: ['RS256'],
    // Per Google's RISC spec, SETs represent historical security events and do not expire.
    enforceExpiration: false,
    parseEvents: parseGoogleRiscEvents,
    matchRevokedToken: matchGoogleRevokedToken,
    ...overrides,
  };
}

interface DiscoveryDocument {
  issuer: string;
  jwks_uri: string;
}

function isSecurityEventAlgorithm(alg: string): alg is SecurityEventAlgorithm {
  return alg === 'RS256' || alg === 'PS256' || alg === 'ES256';
}

/**
 * Provider-agnostic RFC 8417 Security Event Token verifier using Web Crypto.
 * Caches discovery metadata and public keys in memory and performs single-flight,
 * rate-limited JWKS refreshes when a token references an unknown `kid`.
 */
export class SecurityEventTokenVerifier {
  private readonly profile: SecurityEventProviderProfile;
  private readonly audiences: Set<string>;
  private readonly allowedAlgorithms: Set<SecurityEventAlgorithm>;
  private readonly enforceExpiration: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly cacheTtlMs: number;
  private readonly minRefreshIntervalMs: number;
  private readonly now: () => number;

  private _discovery: DiscoveryDocument | null = null;
  private _discoveryExpiresAt = 0;
  private _discoveryInflight: Promise<DiscoveryDocument> | null = null;

  private _jwksKeys = new Map<string, Map<SecurityEventAlgorithm, CryptoKey>>();
  private _jwksExpiresAt = 0;
  private _jwksLastFetchedAt = 0;
  private _jwksInflight: Promise<Map<string, Map<SecurityEventAlgorithm, CryptoKey>>> | null = null;

  constructor(options: SecurityEventTokenVerifierOptions) {
    this.profile = options.profile;
    this.audiences = new Set(options.audiences ?? []);
    this.allowedAlgorithms = new Set(this.profile.allowedAlgorithms ?? ['RS256']);
    this.enforceExpiration = Boolean(this.profile.enforceExpiration);
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.cacheTtlMs = options.cacheTtlMs ?? 60 * 60 * 1000;
    this.minRefreshIntervalMs = options.minRefreshIntervalMs ?? 30 * 1000;
    this.now = options.now ?? (() => Date.now());
  }

  private async _getDiscovery(): Promise<DiscoveryDocument> {
    const discoveryUrl = this.profile.discoveryUrl;
    if (!discoveryUrl) {
      return {
        issuer: this.profile.defaultIssuer,
        jwks_uri: this.profile.defaultJwksUrl,
      };
    }
    const now = this.now();
    if (this._discovery && now < this._discoveryExpiresAt) {
      return this._discovery;
    }
    // Deduplicate concurrent discovery fetches on cold start or cache expiry.
    if (!this._discoveryInflight) {
      this._discoveryInflight = (async () => {
        const res = await this.fetchImpl(discoveryUrl, {
          headers: { accept: 'application/json' },
        });
        if (!res.ok) {
          throw new Error(
            `Failed to fetch ${this.profile.providerId} discovery document (${res.status}).`,
          );
        }
        const doc: unknown = await res.json();
        const docObj = isRecord(doc) ? doc : {};
        const issuer =
          typeof docObj['issuer'] === 'string' && docObj['issuer'].trim()
            ? docObj['issuer'].trim()
            : this.profile.defaultIssuer;
        const jwks_uri =
          typeof docObj['jwks_uri'] === 'string' && docObj['jwks_uri'].trim()
            ? docObj['jwks_uri'].trim()
            : this.profile.defaultJwksUrl;
        this._discovery = { issuer, jwks_uri };
        this._discoveryExpiresAt = this.now() + this.cacheTtlMs;
        return this._discovery;
      })().finally(() => {
        this._discoveryInflight = null;
      });
    }
    return this._discoveryInflight;
  }

  private async _loadJwks(
    jwksUri: string,
    forceRefresh: boolean,
  ): Promise<Map<string, Map<SecurityEventAlgorithm, CryptoKey>>> {
    const now = this.now();
    if (!forceRefresh && this._jwksKeys.size > 0 && now < this._jwksExpiresAt) {
      return this._jwksKeys;
    }
    // Rate-limit forced refreshes so an attacker sending random `kid` headers
    // cannot trigger unbounded outbound requests to the identity provider's JWKS.
    if (forceRefresh && now - this._jwksLastFetchedAt < this.minRefreshIntervalMs) {
      return this._jwksKeys;
    }
    if (!this._jwksInflight) {
      this._jwksInflight = (async () => {
        const res = await this.fetchImpl(jwksUri, {
          headers: { accept: 'application/json' },
        });
        if (!res.ok) {
          throw new Error(`Failed to fetch ${this.profile.providerId} JWKS (${res.status}).`);
        }
        const body: unknown = await res.json();
        const keys = isRecord(body) && Array.isArray(body['keys']) ? body['keys'] : [];
        const nextMap = new Map<string, Map<SecurityEventAlgorithm, CryptoKey>>();
        for (const jwk of keys) {
          if (!isRecord(jwk) || typeof jwk['kid'] !== 'string') continue;
          const byAlg = new Map<SecurityEventAlgorithm, CryptoKey>();
          for (const alg of this.allowedAlgorithms) {
            const spec = ALGORITHM_PARAMS[alg];
            if (jwk['kty'] !== spec.kty) continue;
            try {
              const cryptoKey = await crypto.subtle.importKey(
                'jwk',
                jwk as { kty: string },
                spec.importParams,
                false,
                ['verify'],
              );
              byAlg.set(alg, cryptoKey);
            } catch {
              // Ignore JWKS entries whose curve or parameters do not match this algorithm.
            }
          }
          if (byAlg.size > 0) {
            nextMap.set(jwk['kid'], byAlg);
          }
        }
        this._jwksKeys = nextMap;
        const fetchedAt = this.now();
        this._jwksLastFetchedAt = fetchedAt;
        this._jwksExpiresAt = fetchedAt + this.cacheTtlMs;
        return this._jwksKeys;
      })().finally(() => {
        this._jwksInflight = null;
      });
    }
    return this._jwksInflight;
  }

  private async _resolveSigningKey(
    kid: string,
    alg: SecurityEventAlgorithm,
    jwksUri: string,
  ): Promise<CryptoKey | null> {
    const keys = await this._loadJwks(jwksUri, false);
    const existing = keys.get(kid)?.get(alg);
    if (existing) return existing;
    // Key rotation can publish a new `kid` before the 1-hour cache expires; refresh once.
    const refreshed = await this._loadJwks(jwksUri, true);
    return refreshed.get(kid)?.get(alg) ?? null;
  }

  /**
   * Cryptographically verify a compact JWS Security Event Token and decode its
   * normalized events. Always verifies the signature before trusting any claim.
   *
   * @throws {SecurityEventValidationError} When the token fails structural, signature, or claim checks.
   */
  async verify(token: string): Promise<VerifiedSecurityEventToken> {
    if (typeof token !== 'string') {
      throw new SecurityEventValidationError('invalid_request', 'SET body must be a string.');
    }
    const trimmed = token.trim();
    const parts = trimmed.split('.');
    const headerB64 = parts[0];
    const payloadB64 = parts[1];
    const signatureB64 = parts[2];
    if (parts.length !== 3 || !headerB64 || !payloadB64 || !signatureB64) {
      throw new SecurityEventValidationError('invalid_request', 'SET must be a compact JWS.');
    }
    const header = decodeJsonSegment(headerB64, 'header');
    const alg = typeof header['alg'] === 'string' ? header['alg'] : '';
    if (!isSecurityEventAlgorithm(alg) || !this.allowedAlgorithms.has(alg)) {
      throw new SecurityEventValidationError(
        'invalid_request',
        `Unsupported SET alg "${String(header['alg'])}".`,
      );
    }
    const algSpec = ALGORITHM_PARAMS[alg];
    if (typeof header['kid'] !== 'string' || !header['kid'].trim()) {
      throw new SecurityEventValidationError('invalid_key', 'SET header is missing kid.');
    }

    const discovery = await this._getDiscovery();
    const publicKey = await this._resolveSigningKey(header['kid'], alg, discovery.jwks_uri);
    if (!publicKey) {
      throw new SecurityEventValidationError(
        'invalid_key',
        `Unknown signing key id "${header['kid']}".`,
      );
    }

    const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureBytes = base64UrlToBytes(signatureB64);
    const validSig = await crypto.subtle.verify(
      algSpec.verifyParams,
      publicKey,
      signatureBytes,
      signingInput,
    );
    if (!validSig) {
      throw new SecurityEventValidationError(
        'authentication_failed',
        'SET signature verification failed.',
      );
    }

    const payload = decodeJsonSegment(payloadB64, 'payload');
    const acceptedIssuers = new Set(
      [discovery.issuer, ...(this.profile.acceptedIssuers ?? [])]
        .map(normalizeIssuer)
        .filter(Boolean),
    );
    if (
      typeof payload['iss'] !== 'string' ||
      !acceptedIssuers.has(normalizeIssuer(payload['iss']))
    ) {
      throw new SecurityEventValidationError(
        'invalid_request',
        'SET issuer does not match the configured provider.',
      );
    }

    const audList = Array.isArray(payload['aud'])
      ? payload['aud'].filter((value): value is string => typeof value === 'string')
      : typeof payload['aud'] === 'string'
        ? [payload['aud']]
        : [];
    const matchedAudience = audList.find((aud) => this.audiences.has(aud));
    if (!matchedAudience) {
      // Never echo expected client IDs in the error response.
      throw new SecurityEventValidationError(
        'invalid_request',
        'SET audience does not match any configured client ID.',
      );
    }

    if (this.enforceExpiration && typeof payload['exp'] === 'number') {
      if (payload['exp'] * 1000 < this.now()) {
        throw new SecurityEventValidationError('invalid_request', 'SET has expired.');
      }
    }

    if (typeof payload['jti'] !== 'string' || !payload['jti'].trim()) {
      throw new SecurityEventValidationError('invalid_request', 'SET is missing jti.');
    }
    if (typeof payload['iat'] !== 'number' || !Number.isFinite(payload['iat'])) {
      throw new SecurityEventValidationError('invalid_request', 'SET is missing numeric iat.');
    }
    const eventsObj = payload['events'];
    if (!isRecord(eventsObj)) {
      throw new SecurityEventValidationError('invalid_request', 'SET missing events object.');
    }
    if (Object.keys(eventsObj).length === 0) {
      throw new SecurityEventValidationError('invalid_request', 'SET events object is empty.');
    }

    const events = this.profile.parseEvents(eventsObj, acceptedIssuers);
    return {
      providerId: this.profile.providerId,
      jti: payload['jti'].trim(),
      iss: payload['iss'],
      aud: matchedAudience,
      iat: payload['iat'],
      events,
    };
  }
}

function isAcceptedContentType(contentTypeHeader: string | null): boolean {
  if (!contentTypeHeader) return true;
  const mediaType = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mediaType === 'application/secevent+jwt' ||
    mediaType === 'application/jwt' ||
    mediaType === 'text/plain'
  );
}

function rfc8935Error(status: number, err: string, description: string): Response {
  return new Response(JSON.stringify({ err, description }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/**
 * Provider-agnostic Fetch API handler for `POST /webhooks/security-events/:provider`.
 * Validates HTTP method, media type, body size, SET signature/claims, and `(providerId, jti)`
 * deduplication before invoking product handlers. Returns `202 Accepted` for valid events
 * (including duplicates and unlinked subjects) to prevent subject enumeration.
 */
export async function handleSecurityEventRequest(
  request: Request,
  options: HandleSecurityEventRequestOptions,
): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') {
    return rfc8935Error(405, 'invalid_request', 'Method not allowed; use POST.');
  }

  const audiences = options.audiences ?? [];
  if (audiences.length === 0) {
    return rfc8935Error(503, 'not_configured', 'Security event receiver is not configured.');
  }

  if (!isAcceptedContentType(request.headers.get('content-type'))) {
    return rfc8935Error(415, 'invalid_request', 'Expected Content-Type: application/secevent+jwt.');
  }

  const maxBodyBytes = options.maxBodyBytes ?? SECURITY_EVENTS_MAX_BODY_BYTES;
  const rawBytes = new Uint8Array(await request.arrayBuffer());
  if (rawBytes.byteLength === 0) {
    return rfc8935Error(400, 'invalid_request', 'Empty SET body.');
  }
  if (rawBytes.byteLength > maxBodyBytes) {
    return rfc8935Error(413, 'invalid_request', 'SET body exceeds maximum allowed size.');
  }

  const token = new TextDecoder().decode(rawBytes).trim();
  const verifier =
    options.verifier ??
    new SecurityEventTokenVerifier({
      ...(options.verifierOptions ?? {}),
      profile: options.profile,
      audiences,
    });

  let verified: VerifiedSecurityEventToken;
  try {
    verified = await verifier.verify(token);
  } catch (err) {
    if (err instanceof SecurityEventValidationError) {
      return rfc8935Error(err.status, err.code, err.message);
    }
    throw err;
  }

  const nowMs = (options.now ?? (() => Date.now()))();
  if (options.dedupStore) {
    const claimed = await options.dedupStore.claimEvent({
      providerId: verified.providerId,
      jti: verified.jti,
      eventTypes: verified.events.map((event) => event.eventType),
      receivedAtMs: nowMs,
      expiresAtMs: nowMs + (options.dedupTtlMs ?? SECURITY_EVENTS_DEFAULT_DEDUP_TTL_MS),
    });
    // Return 202 on redelivery so the transmitter stops retrying without repeating side effects.
    if (!claimed) {
      return new Response(null, { status: 202 });
    }
  }

  const { handlers } = options;
  for (const event of verified.events) {
    const base = {
      providerId: verified.providerId,
      jti: verified.jti,
      iat: verified.iat,
      eventType: event.eventType,
    };
    switch (event.action) {
      case 'sessions_revoked':
        await handlers.onSessionsRevoked({ ...base, subject: event.subject });
        break;
      case 'tokens_revoked':
        await handlers.onTokensRevoked({ ...base, subject: event.subject });
        break;
      case 'token_revoked':
        await handlers.onTokenRevoked({
          ...base,
          tokenSubject: event.tokenSubject,
          matchToken: options.profile.matchRevokedToken ?? (async () => false),
        });
        break;
      case 'account_disabled':
        await handlers.onAccountDisabled(
          event.reason !== undefined
            ? { ...base, subject: event.subject, reason: event.reason }
            : { ...base, subject: event.subject },
        );
        break;
      case 'account_enabled':
        await handlers.onAccountEnabled({ ...base, subject: event.subject });
        break;
      case 'credential_change_required':
        await handlers.onCredentialChangeRequired({ ...base, subject: event.subject });
        break;
      case 'verification':
        if (handlers.onVerification) {
          await handlers.onVerification(
            event.state !== undefined ? { ...base, state: event.state } : base,
          );
        }
        break;
      default:
        break;
    }
  }

  return new Response(null, { status: 202 });
}

/**
 * Convenience wrapper around `SecurityEventTokenVerifier` preconfigured with `createGoogleRiscProfile()`.
 */
export function createGoogleRiscVerifier(
  options: CreateGoogleRiscVerifierOptions,
): SecurityEventTokenVerifier {
  return new SecurityEventTokenVerifier({
    ...options,
    profile: createGoogleRiscProfile(options.profileOverrides),
  });
}

/**
 * Convenience wrapper around `handleSecurityEventRequest` preconfigured with `createGoogleRiscProfile()`.
 */
export function handleGoogleRiscRequest(
  request: Request,
  options: HandleGoogleRiscRequestOptions,
): Promise<Response> {
  return handleSecurityEventRequest(request, {
    ...options,
    profile: createGoogleRiscProfile(options.profileOverrides),
  });
}

/** OpenID RISC push delivery method URI for Google Cross-Account Protection streams. */
export const GOOGLE_RISC_PUSH_DELIVERY_METHOD =
  'https://schemas.openid.net/secevent/risc/delivery-method/push' as const;

/** OAuth 2.0 scopes required to read, reconcile, enable/disable, and verify a Google RISC stream. */
export const GOOGLE_RISC_MANAGEMENT_SCOPES: readonly string[] = Object.freeze([
  'https://www.googleapis.com/auth/risc.configuration.readwrite',
  'https://www.googleapis.com/auth/risc.verify',
  'https://www.googleapis.com/auth/risc.status.readwrite',
]);

/** Google Cross-Account Protection (RISC) stream management API endpoints. */
export const GOOGLE_RISC_API_ENDPOINTS = Object.freeze({
  getConfig: 'https://risc.googleapis.com/v1beta/stream',
  updateConfig: 'https://risc.googleapis.com/v1beta/stream:update',
  getStatus: 'https://risc.googleapis.com/v1beta/stream/status',
  updateStatus: 'https://risc.googleapis.com/v1beta/stream/status:update',
  verify: 'https://risc.googleapis.com/v1beta/stream:verify',
});

/**
 * Build the canonical push webhook URL (`<origin>/webhooks/security-events/<providerId>`)
 * so control planes and product backends never drift on path structure.
 */
export function buildSecurityEventWebhookUrl(baseUrl: string, providerId: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(providerId)) {
    throw new Error(`Invalid security-event provider identifier "${String(providerId)}".`);
  }
  const parsed = new URL(baseUrl);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    throw new Error('Security-event webhook base URL must use https (or http for localhost).');
  }
  return `${parsed.origin}${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/${providerId}`;
}

/**
 * Validate a declarative desired-state switch payload (`{ enabled: boolean, reason?: string }`).
 * Rejects imperative/missing toggle payloads so control-plane endpoints stay strictly idempotent.
 */
export function parseStreamSwitchPayload(input: unknown): StreamSwitchPayload {
  if (!isRecord(input)) {
    throw new SecurityEventValidationError(
      'invalid_request',
      'Switch payload must be a JSON object with a boolean "enabled" field.',
    );
  }
  if (typeof input['enabled'] !== 'boolean') {
    throw new SecurityEventValidationError(
      'invalid_request',
      'Switch payload requires a boolean "enabled" field.',
    );
  }
  const reason =
    typeof input['reason'] === 'string' && input['reason'].trim().length > 0
      ? input['reason'].trim().slice(0, 256)
      : undefined;
  return reason !== undefined
    ? { enabled: input['enabled'], reason }
    : { enabled: input['enabled'] };
}

function normalizeUrlForComparison(url: string | null | undefined): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    return new URL(url.trim()).toString();
  } catch {
    return url.trim();
  }
}

function uniqueSortedStrings(values: readonly string[] | undefined): string[] {
  return Array.from(
    new Set((values ?? []).filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim())),
  ).sort();
}

/**
 * Pure drift detector comparing an observed remote stream against a desired stream state.
 * Powers both idempotent reconciliation and operator UI drift indicators.
 */
export function computeSecurityEventStreamDrift(
  observed: SecurityEventStreamConfig | null,
  desired: DesiredSecurityEventStreamState,
): SecurityEventStreamDrift {
  const desiredEvents = uniqueSortedStrings(desired.eventsRequested);
  const desiredEndpoint = normalizeUrlForComparison(desired.endpointUrl);
  const desiredDeliveryMethod = desired.deliveryMethod ?? GOOGLE_RISC_PUSH_DELIVERY_METHOD;
  const desiredStatus = desired.enabled ? 'enabled' : 'disabled';

  if (!observed || observed.status === 'unconfigured') {
    return {
      endpointMismatch: desired.enabled,
      deliveryMethodMismatch: desired.enabled,
      missingEvents: desired.enabled ? desiredEvents : [],
      extraEvents: [],
      statusMismatch: desired.enabled,
      hasDrift: desired.enabled,
    };
  }

  const observedEvents = new Set(uniqueSortedStrings(observed.eventsRequested));
  const desiredSet = new Set(desiredEvents);
  const missingEvents = desiredEvents.filter((evt) => !observedEvents.has(evt));
  const extraEvents = Array.from(observedEvents)
    .filter((evt) => !desiredSet.has(evt))
    .sort();
  const observedEndpoint = normalizeUrlForComparison(observed.endpointUrl);
  const endpointMismatch = desiredEndpoint !== observedEndpoint;
  const deliveryMethodMismatch =
    Boolean(desiredDeliveryMethod) &&
    Boolean(observed.deliveryMethod) &&
    observed.deliveryMethod !== desiredDeliveryMethod;
  const statusMismatch = observed.status !== desiredStatus;

  // When desired is disabled, only an actively enabled remote stream counts as actionable drift.
  const hasDrift = desired.enabled
    ? endpointMismatch ||
      deliveryMethodMismatch ||
      missingEvents.length > 0 ||
      extraEvents.length > 0 ||
      statusMismatch
    : observed.status === 'enabled';

  return {
    endpointMismatch,
    deliveryMethodMismatch,
    missingEvents,
    extraEvents,
    statusMismatch,
    hasDrift,
  };
}

/**
 * Idempotently converge a remote security-event stream to `desired` using a read-compare-mutate
 * loop. Calling this twice with the same desired state performs zero remote mutations on the
 * second call (`changed: false`, `actions: []`).
 */
export async function reconcileSecurityEventStream(
  adapter: SecurityEventStreamAdapter,
  desired: DesiredSecurityEventStreamState,
): Promise<ReconcileSecurityEventStreamResult> {
  const normalizedEvents = uniqueSortedStrings(desired.eventsRequested);
  const deliveryMethod = desired.deliveryMethod ?? GOOGLE_RISC_PUSH_DELIVERY_METHOD;
  const normalizedDesired: DesiredSecurityEventStreamState = {
    enabled: Boolean(desired.enabled),
    endpointUrl: desired.endpointUrl,
    eventsRequested: normalizedEvents,
    deliveryMethod,
    ...(desired.reason !== undefined ? { reason: desired.reason } : {}),
  };

  const before = await adapter.readStream();
  const initialDrift = computeSecurityEventStreamDrift(before, normalizedDesired);
  const actions: SecurityEventStreamReconcileAction[] = [];

  if (normalizedDesired.enabled) {
    const needsConfig =
      !before ||
      before.status === 'unconfigured' ||
      initialDrift.endpointMismatch ||
      initialDrift.deliveryMethodMismatch ||
      initialDrift.missingEvents.length > 0 ||
      initialDrift.extraEvents.length > 0;
    if (needsConfig) {
      await adapter.updateConfig({
        deliveryMethod,
        endpointUrl: normalizedDesired.endpointUrl,
        eventsRequested: normalizedEvents,
      });
      actions.push('updated_config');
    }
    if (!before || before.status !== 'enabled') {
      await adapter.updateStatus({
        status: 'enabled',
        ...(normalizedDesired.reason !== undefined ? { reason: normalizedDesired.reason } : {}),
      });
      actions.push('enabled');
    }
  } else if (before && before.status === 'enabled') {
    await adapter.updateStatus({
      status: 'disabled',
      ...(normalizedDesired.reason !== undefined ? { reason: normalizedDesired.reason } : {}),
    });
    actions.push('disabled');
  }

  const after = actions.length > 0 ? await adapter.readStream() : before;
  const stream: SecurityEventStreamConfig = after ?? {
    deliveryMethod,
    endpointUrl: normalizedDesired.enabled ? normalizedDesired.endpointUrl : null,
    eventsRequested: normalizedDesired.enabled ? normalizedEvents : [],
    status: normalizedDesired.enabled ? 'enabled' : 'unconfigured',
    statusReason: normalizedDesired.reason ?? null,
    checkedAt: new Date().toISOString(),
  };

  return {
    providerId: adapter.providerId,
    changed: actions.length > 0,
    actions,
    desired: {
      enabled: normalizedDesired.enabled,
      endpointUrl: normalizedDesired.endpointUrl,
      eventsRequested: normalizedEvents,
    },
    stream,
    drift: computeSecurityEventStreamDrift(stream, normalizedDesired),
  };
}

function encodeBase64UrlBytes(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeBase64UrlJson(value: unknown): string {
  return encodeBase64UrlBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function decodePemPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const stripped = pem.replace(/-----(?:BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const binary = atob(stripped);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Mint a short-lived Google OAuth 2.0 access token for RISC stream management from a
 * Google service-account JSON key using Web Crypto (`crypto.subtle`) so it runs in both
 * Cloudflare Workers and Node.js 22+ without external dependencies.
 */
export async function mintGoogleRiscAccessToken(
  serviceAccount: string | GoogleServiceAccountKey,
  options: MintGoogleRiscAccessTokenOptions = {},
): Promise<{ accessToken: string; expiresIn: number }> {
  const parsed: unknown =
    typeof serviceAccount === 'string' ? JSON.parse(serviceAccount) : serviceAccount;
  if (
    !isRecord(parsed) ||
    typeof parsed['client_email'] !== 'string' ||
    typeof parsed['private_key'] !== 'string'
  ) {
    throw new Error('Google service account JSON must include client_email and private_key.');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowSec = Math.floor((options.now ? options.now() : Date.now()) / 1000);
  const tokenUri =
    typeof parsed['token_uri'] === 'string' && parsed['token_uri'].trim()
      ? parsed['token_uri'].trim()
      : 'https://oauth2.googleapis.com/token';
  const scopes = options.scopes ?? GOOGLE_RISC_MANAGEMENT_SCOPES;

  const header = encodeBase64UrlJson({ alg: 'RS256', typ: 'JWT' });
  const claimSet = encodeBase64UrlJson({
    iss: parsed['client_email'],
    scope: scopes.join(' '),
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 300,
  });
  const signingInput = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    decodePemPkcs8(parsed['private_key']),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${encodeBase64UrlBytes(new Uint8Array(signature))}`;

  const res = await fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (${res.status}).`);
  }
  const body: unknown = await res.json();
  if (!isRecord(body) || typeof body['access_token'] !== 'string') {
    throw new Error('Google OAuth token response did not contain access_token.');
  }
  return {
    accessToken: body['access_token'],
    expiresIn: typeof body['expires_in'] === 'number' ? body['expires_in'] : 300,
  };
}

/**
 * Create a `SecurityEventStreamAdapter` backed by Google's RISC Stream Management API.
 * Treats HTTP 404 on `GET /v1beta/stream` as `null` (unconfigured) so the reconciler
 * can initialize a new stream idempotently.
 */
export function createGoogleRiscStreamAdapter(
  options: CreateGoogleRiscStreamAdapterOptions,
): SecurityEventStreamAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const endpoints = { ...GOOGLE_RISC_API_ENDPOINTS, ...(options.endpoints ?? {}) };

  async function requestJson(
    method: string,
    url: string,
    body: unknown,
    allow404 = false,
  ): Promise<Record<string, unknown> | null> {
    const token = await options.getAccessToken();
    const res = await fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (allow404 && res.status === 404) {
      return null;
    }
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Google RISC API ${method} ${url} failed (${res.status}).`);
    }
    if (!text.trim()) return {};
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : {};
  }

  return {
    providerId: GOOGLE_RISC_PROVIDER_ID,
    async readStream(): Promise<SecurityEventStreamConfig | null> {
      const config = await requestJson('GET', endpoints.getConfig, undefined, true);
      if (!config) return null;
      const statusDoc = await requestJson('GET', endpoints.getStatus, undefined, true);
      const rawStatus =
        statusDoc && typeof statusDoc['status'] === 'string'
          ? statusDoc['status'].toLowerCase()
          : '';
      const status: SecurityEventStreamStatus =
        rawStatus === 'enabled' ? 'enabled' : rawStatus === 'disabled' ? 'disabled' : 'unknown';
      const delivery = isRecord(config['delivery']) ? config['delivery'] : {};
      return {
        deliveryMethod:
          typeof delivery['delivery_method'] === 'string'
            ? delivery['delivery_method']
            : GOOGLE_RISC_PUSH_DELIVERY_METHOD,
        endpointUrl: typeof delivery['url'] === 'string' ? delivery['url'] : null,
        eventsRequested: Array.isArray(config['events_requested'])
          ? config['events_requested'].filter((v): v is string => typeof v === 'string')
          : [],
        eventsDelivered: Array.isArray(config['events_delivered'])
          ? config['events_delivered'].filter((v): v is string => typeof v === 'string')
          : [],
        status,
        statusReason:
          statusDoc && typeof statusDoc['reason'] === 'string' ? statusDoc['reason'] : null,
        checkedAt: new Date(now()).toISOString(),
      };
    },
    async updateConfig({ deliveryMethod, endpointUrl, eventsRequested }) {
      await requestJson('POST', endpoints.updateConfig, {
        delivery: {
          delivery_method: deliveryMethod,
          url: endpointUrl,
        },
        events_requested: [...eventsRequested],
      });
    },
    async updateStatus({ status, reason }) {
      await requestJson('POST', endpoints.updateStatus, {
        status,
        ...(reason ? { reason } : {}),
      });
    },
    async verify({ state }) {
      await requestJson('POST', endpoints.verify, { state });
      return { state, sentAt: new Date(now()).toISOString() };
    },
  };
}

/**
 * Convenience wrapper that idempotently reconciles a Google Cross-Account Protection (RISC)
 * push stream using `createGoogleRiscStreamAdapter` and `reconcileSecurityEventStream`.
 */
export function reconcileGoogleRiscStream(
  options: ReconcileGoogleRiscStreamOptions,
): Promise<ReconcileSecurityEventStreamResult> {
  const adapter = createGoogleRiscStreamAdapter({
    getAccessToken: options.getAccessToken,
    ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.endpoints !== undefined ? { endpoints: options.endpoints } : {}),
  });
  return reconcileSecurityEventStream(adapter, {
    enabled: options.enabled,
    endpointUrl: options.endpointUrl,
    eventsRequested: options.eventsRequested ?? GOOGLE_RISC_ALL_EVENT_TYPES,
    deliveryMethod: GOOGLE_RISC_PUSH_DELIVERY_METHOD,
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
  });
}
