export const SECURITY_EVENTS_WEBHOOK_BASE_PATH = '/webhooks/security-events';
export const SECURITY_EVENTS_MAX_BODY_BYTES = 64 * 1024;
export const SECURITY_EVENTS_DEFAULT_DEDUP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const GOOGLE_RISC_PROVIDER_ID = 'google';
export const GOOGLE_RISC_DISCOVERY_URL =
  'https://accounts.google.com/.well-known/risc-configuration';
export const GOOGLE_RISC_DEFAULT_ISSUER = 'https://accounts.google.com';
export const GOOGLE_RISC_DEFAULT_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export const GOOGLE_RISC_EVENT_TYPES = Object.freeze({
  SESSIONS_REVOKED: 'https://schemas.openid.net/secevent/risc/event-type/sessions-revoked',
  TOKENS_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/tokens-revoked',
  TOKEN_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/token-revoked',
  ACCOUNT_DISABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-disabled',
  ACCOUNT_ENABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-enabled',
  ACCOUNT_CREDENTIAL_CHANGE_REQUIRED:
    'https://schemas.openid.net/secevent/risc/event-type/account-credential-change-required',
  VERIFICATION: 'https://schemas.openid.net/secevent/risc/event-type/verification',
});

export const GOOGLE_RISC_ALL_EVENT_TYPES = Object.freeze(Object.values(GOOGLE_RISC_EVENT_TYPES));

const ALGORITHM_PARAMS = Object.freeze({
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

export class SecurityEventValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'SecurityEventValidationError';
    this.code = code;
    this.status = status;
  }
}

export function parseSecurityEventAudiences(...values) {
  const seen = new Set();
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

function normalizeIssuer(issuer) {
  return typeof issuer === 'string' ? issuer.trim().replace(/\/+$/, '') : '';
}

function base64UrlToBytes(input) {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new SecurityEventValidationError('invalid_request', 'Invalid base64url encoding in SET.');
  }
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function timingSafeStringEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function decodeJsonSegment(segment, label) {
  try {
    const bytes = base64UrlToBytes(segment);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof SecurityEventValidationError) throw err;
    throw new SecurityEventValidationError('invalid_request', `Malformed SET ${label}.`);
  }
}

function extractSubjectId(subject, acceptedIssuers) {
  if (!subject || typeof subject !== 'object' || Array.isArray(subject)) return null;
  const sub = typeof subject.sub === 'string' ? subject.sub.trim() : '';
  if (!sub) return null;
  const subjectType = subject.subject_type;
  if (subjectType === 'iss-sub' || subjectType === undefined) {
    if (typeof subject.iss === 'string' && acceptedIssuers.size > 0) {
      if (!acceptedIssuers.has(normalizeIssuer(subject.iss))) return null;
    }
  }
  return sub;
}

function extractTokenSubject(subject) {
  if (!subject || typeof subject !== 'object' || Array.isArray(subject)) return null;
  if (
    typeof subject.token_type !== 'string' ||
    typeof subject.token_identifier_alg !== 'string' ||
    typeof subject.token !== 'string' ||
    !subject.token.trim()
  ) {
    return null;
  }
  return {
    tokenType: subject.token_type,
    tokenIdentifierAlg: subject.token_identifier_alg,
    token: subject.token,
  };
}

/**
 * Parse a Google RISC `events` claim into provider-agnostic normalized security events.
 */
export function parseGoogleRiscEvents(
  eventsObj,
  acceptedIssuers = new Set(['https://accounts.google.com', 'accounts.google.com']),
) {
  const entries = Object.entries(eventsObj);
  const parsed = [];
  for (const [eventType, rawDetail] of entries) {
    const detail =
      rawDetail && typeof rawDetail === 'object' && !Array.isArray(rawDetail) ? rawDetail : {};
    switch (eventType) {
      case GOOGLE_RISC_EVENT_TYPES.VERIFICATION:
        parsed.push({
          action: 'verification',
          eventType,
          state: typeof detail.state === 'string' ? detail.state : undefined,
        });
        break;
      case GOOGLE_RISC_EVENT_TYPES.SESSIONS_REVOKED: {
        const subject = extractSubjectId(detail.subject, acceptedIssuers);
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
        const subject = extractSubjectId(detail.subject, acceptedIssuers);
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
        const tokenSubject = extractTokenSubject(detail.subject);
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
        const subject = extractSubjectId(detail.subject, acceptedIssuers);
        if (!subject) {
          throw new SecurityEventValidationError(
            'invalid_request',
            `Missing subject for ${eventType}.`,
          );
        }
        parsed.push({
          action: 'account_disabled',
          eventType,
          subject,
          reason: typeof detail.reason === 'string' ? detail.reason : undefined,
        });
        break;
      }
      case GOOGLE_RISC_EVENT_TYPES.ACCOUNT_ENABLED: {
        const subject = extractSubjectId(detail.subject, acceptedIssuers);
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
        const subject = extractSubjectId(detail.subject, acceptedIssuers);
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
 * Match a stored Google OAuth refresh token against a Google RISC `token-revoked` subject
 * (`prefix` or `hash_base64_sha512_sha512`).
 */
export async function matchGoogleRevokedToken(storedRefreshToken, tokenSubject) {
  if (!storedRefreshToken || !tokenSubject) return false;
  if (tokenSubject.tokenType !== 'refresh_token') return false;
  if (tokenSubject.tokenIdentifierAlg === 'prefix') {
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
export function createGoogleRiscProfile(overrides = {}) {
  return {
    providerId: GOOGLE_RISC_PROVIDER_ID,
    discoveryUrl: GOOGLE_RISC_DISCOVERY_URL,
    defaultIssuer: GOOGLE_RISC_DEFAULT_ISSUER,
    defaultJwksUrl: GOOGLE_RISC_DEFAULT_JWKS_URL,
    acceptedIssuers: ['https://accounts.google.com', 'accounts.google.com'],
    allowedAlgorithms: ['RS256'],
    enforceExpiration: false,
    parseEvents: parseGoogleRiscEvents,
    matchRevokedToken: matchGoogleRevokedToken,
    ...overrides,
  };
}

/**
 * Provider-agnostic RFC 8417 Security Event Token verifier using Web Crypto.
 */
export class SecurityEventTokenVerifier {
  constructor(options) {
    this.profile = options.profile;
    this.audiences = new Set(options.audiences ?? []);
    this.allowedAlgorithms = new Set(this.profile.allowedAlgorithms ?? ['RS256']);
    this.enforceExpiration = Boolean(this.profile.enforceExpiration);
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.cacheTtlMs = options.cacheTtlMs ?? 60 * 60 * 1000;
    this.minRefreshIntervalMs = options.minRefreshIntervalMs ?? 30 * 1000;
    this.now = options.now ?? (() => Date.now());

    this._discovery = null;
    this._discoveryExpiresAt = 0;
    this._discoveryInflight = null;

    this._jwksKeys = new Map();
    this._jwksExpiresAt = 0;
    this._jwksLastFetchedAt = 0;
    this._jwksInflight = null;
  }

  async _getDiscovery() {
    if (!this.profile.discoveryUrl) {
      return {
        issuer: this.profile.defaultIssuer,
        jwks_uri: this.profile.defaultJwksUrl,
      };
    }
    const now = this.now();
    if (this._discovery && now < this._discoveryExpiresAt) {
      return this._discovery;
    }
    if (!this._discoveryInflight) {
      this._discoveryInflight = (async () => {
        const res = await this.fetchImpl(this.profile.discoveryUrl, {
          headers: { accept: 'application/json' },
        });
        if (!res.ok) {
          throw new Error(
            `Failed to fetch ${this.profile.providerId} discovery document (${res.status}).`,
          );
        }
        const doc = await res.json();
        const issuer =
          typeof doc?.issuer === 'string' && doc.issuer.trim()
            ? doc.issuer.trim()
            : this.profile.defaultIssuer;
        const jwks_uri =
          typeof doc?.jwks_uri === 'string' && doc.jwks_uri.trim()
            ? doc.jwks_uri.trim()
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

  async _loadJwks(jwksUri, forceRefresh) {
    const now = this.now();
    if (!forceRefresh && this._jwksKeys.size > 0 && now < this._jwksExpiresAt) {
      return this._jwksKeys;
    }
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
        const body = await res.json();
        const keys = Array.isArray(body?.keys) ? body.keys : [];
        const nextMap = new Map();
        for (const jwk of keys) {
          if (!jwk || typeof jwk !== 'object' || typeof jwk.kid !== 'string') continue;
          const byAlg = new Map();
          for (const alg of this.allowedAlgorithms) {
            const spec = ALGORITHM_PARAMS[alg];
            if (!spec || jwk.kty !== spec.kty) continue;
            try {
              const cryptoKey = await crypto.subtle.importKey(
                'jwk',
                jwk,
                spec.importParams,
                false,
                ['verify'],
              );
              byAlg.set(alg, cryptoKey);
            } catch {
              // Ignore incompatible key entries.
            }
          }
          if (byAlg.size > 0) {
            nextMap.set(jwk.kid, byAlg);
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

  async _resolveSigningKey(kid, alg, jwksUri) {
    const keys = await this._loadJwks(jwksUri, false);
    const existing = keys.get(kid)?.get(alg);
    if (existing) return existing;
    const refreshed = await this._loadJwks(jwksUri, true);
    return refreshed.get(kid)?.get(alg) ?? null;
  }

  async verify(token) {
    if (typeof token !== 'string') {
      throw new SecurityEventValidationError('invalid_request', 'SET body must be a string.');
    }
    const trimmed = token.trim();
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts.some((p) => !p)) {
      throw new SecurityEventValidationError('invalid_request', 'SET must be a compact JWS.');
    }
    const [headerB64, payloadB64, signatureB64] = parts;
    const header = decodeJsonSegment(headerB64, 'header');
    const alg = typeof header.alg === 'string' ? header.alg : '';
    const algSpec = ALGORITHM_PARAMS[alg];
    if (!algSpec || !this.allowedAlgorithms.has(alg)) {
      throw new SecurityEventValidationError(
        'invalid_request',
        `Unsupported SET alg "${String(header.alg)}".`,
      );
    }
    if (typeof header.kid !== 'string' || !header.kid.trim()) {
      throw new SecurityEventValidationError('invalid_key', 'SET header is missing kid.');
    }

    const discovery = await this._getDiscovery();
    const publicKey = await this._resolveSigningKey(header.kid, alg, discovery.jwks_uri);
    if (!publicKey) {
      throw new SecurityEventValidationError(
        'invalid_key',
        `Unknown signing key id "${header.kid}".`,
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
    if (typeof payload.iss !== 'string' || !acceptedIssuers.has(normalizeIssuer(payload.iss))) {
      throw new SecurityEventValidationError(
        'invalid_request',
        'SET issuer does not match the configured provider.',
      );
    }

    const audList = Array.isArray(payload.aud)
      ? payload.aud.filter((value) => typeof value === 'string')
      : typeof payload.aud === 'string'
        ? [payload.aud]
        : [];
    const matchedAudience = audList.find((aud) => this.audiences.has(aud));
    if (!matchedAudience) {
      throw new SecurityEventValidationError(
        'invalid_request',
        'SET audience does not match any configured client ID.',
      );
    }

    if (this.enforceExpiration && typeof payload.exp === 'number') {
      if (payload.exp * 1000 < this.now()) {
        throw new SecurityEventValidationError('invalid_request', 'SET has expired.');
      }
    }

    if (typeof payload.jti !== 'string' || !payload.jti.trim()) {
      throw new SecurityEventValidationError('invalid_request', 'SET is missing jti.');
    }
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) {
      throw new SecurityEventValidationError('invalid_request', 'SET is missing numeric iat.');
    }
    const eventsObj = payload.events;
    if (!eventsObj || typeof eventsObj !== 'object' || Array.isArray(eventsObj)) {
      throw new SecurityEventValidationError('invalid_request', 'SET missing events object.');
    }
    if (Object.keys(eventsObj).length === 0) {
      throw new SecurityEventValidationError('invalid_request', 'SET events object is empty.');
    }

    const events = this.profile.parseEvents(eventsObj, acceptedIssuers);
    return {
      providerId: this.profile.providerId,
      jti: payload.jti.trim(),
      iss: payload.iss,
      aud: matchedAudience,
      iat: payload.iat,
      events,
    };
  }
}

function isAcceptedContentType(contentTypeHeader) {
  if (!contentTypeHeader) return true;
  const mediaType = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mediaType === 'application/secevent+jwt' ||
    mediaType === 'application/jwt' ||
    mediaType === 'text/plain'
  );
}

function rfc8935Error(status, err, description) {
  return new Response(JSON.stringify({ err, description }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/**
 * Provider-agnostic Fetch API handler for `POST /webhooks/security-events/:provider`.
 */
export async function handleSecurityEventRequest(request, options) {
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

  let verified;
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
        await handlers.onAccountDisabled({
          ...base,
          subject: event.subject,
          reason: event.reason,
        });
        break;
      case 'account_enabled':
        await handlers.onAccountEnabled({ ...base, subject: event.subject });
        break;
      case 'credential_change_required':
        await handlers.onCredentialChangeRequired({ ...base, subject: event.subject });
        break;
      case 'verification':
        if (handlers.onVerification) {
          await handlers.onVerification({ ...base, state: event.state });
        }
        break;
      default:
        break;
    }
  }

  return new Response(null, { status: 202 });
}
