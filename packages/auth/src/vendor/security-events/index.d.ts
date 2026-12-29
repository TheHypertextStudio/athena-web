export declare const SECURITY_EVENTS_WEBHOOK_BASE_PATH: '/webhooks/security-events';
export declare const SECURITY_EVENTS_MAX_BODY_BYTES: number;
export declare const SECURITY_EVENTS_DEFAULT_DEDUP_TTL_MS: number;

export declare const GOOGLE_RISC_PROVIDER_ID: 'google';
export declare const GOOGLE_RISC_DISCOVERY_URL: 'https://accounts.google.com/.well-known/risc-configuration';
export declare const GOOGLE_RISC_DEFAULT_ISSUER: 'https://accounts.google.com';
export declare const GOOGLE_RISC_DEFAULT_JWKS_URL: 'https://www.googleapis.com/oauth2/v3/certs';

export declare const GOOGLE_RISC_EVENT_TYPES: Readonly<{
  SESSIONS_REVOKED: 'https://schemas.openid.net/secevent/risc/event-type/sessions-revoked';
  TOKENS_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/tokens-revoked';
  TOKEN_REVOKED: 'https://schemas.openid.net/secevent/oauth/event-type/token-revoked';
  ACCOUNT_DISABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-disabled';
  ACCOUNT_ENABLED: 'https://schemas.openid.net/secevent/risc/event-type/account-enabled';
  ACCOUNT_CREDENTIAL_CHANGE_REQUIRED: 'https://schemas.openid.net/secevent/risc/event-type/account-credential-change-required';
  VERIFICATION: 'https://schemas.openid.net/secevent/risc/event-type/verification';
}>;

export type GoogleRiscEventType =
  (typeof GOOGLE_RISC_EVENT_TYPES)[keyof typeof GOOGLE_RISC_EVENT_TYPES];

export declare const GOOGLE_RISC_ALL_EVENT_TYPES: readonly GoogleRiscEventType[];

export type SecurityEventAlgorithm = 'RS256' | 'PS256' | 'ES256';

export interface SecurityEventTokenSubject {
  tokenType: string;
  tokenIdentifierAlg: string;
  token: string;
}

export type SecurityEvent =
  | { action: 'sessions_revoked'; eventType: string; subject: string }
  | { action: 'tokens_revoked'; eventType: string; subject: string }
  | { action: 'token_revoked'; eventType: string; tokenSubject: SecurityEventTokenSubject }
  | { action: 'account_disabled'; eventType: string; subject: string; reason?: string }
  | { action: 'account_enabled'; eventType: string; subject: string }
  | { action: 'credential_change_required'; eventType: string; subject: string }
  | { action: 'verification'; eventType: string; state?: string }
  | { action: 'unknown'; eventType: string; raw: Record<string, unknown> };

export interface SecurityEventProviderProfile {
  providerId: string;
  discoveryUrl?: string;
  defaultIssuer: string;
  defaultJwksUrl: string;
  acceptedIssuers?: string[];
  allowedAlgorithms?: SecurityEventAlgorithm[];
  enforceExpiration?: boolean;
  parseEvents(eventsObj: Record<string, unknown>, acceptedIssuers: Set<string>): SecurityEvent[];
  matchRevokedToken?(
    storedRefreshToken: string,
    tokenSubject: SecurityEventTokenSubject,
  ): Promise<boolean>;
}

export interface VerifiedSecurityEventToken {
  providerId: string;
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  events: SecurityEvent[];
}

export declare class SecurityEventValidationError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status?: number);
}

export declare function parseSecurityEventAudiences(
  ...values: (string | undefined | null)[]
): string[];

export declare function parseGoogleRiscEvents(
  eventsObj: Record<string, unknown>,
  acceptedIssuers?: Set<string>,
): SecurityEvent[];

export declare function matchGoogleRevokedToken(
  storedRefreshToken: string,
  tokenSubject: SecurityEventTokenSubject,
): Promise<boolean>;

export declare function createGoogleRiscProfile(
  overrides?: Partial<SecurityEventProviderProfile>,
): SecurityEventProviderProfile;

export interface SecurityEventTokenVerifierOptions {
  profile: SecurityEventProviderProfile;
  audiences: string[];
  fetchImpl?: typeof fetch;
  cacheTtlMs?: number;
  minRefreshIntervalMs?: number;
  now?: () => number;
}

export declare class SecurityEventTokenVerifier {
  constructor(options: SecurityEventTokenVerifierOptions);
  verify(token: string): Promise<VerifiedSecurityEventToken>;
}

export interface SecurityEventDedupRecord {
  providerId: string;
  jti: string;
  eventTypes: string[];
  receivedAtMs: number;
  expiresAtMs: number;
}

export interface SecurityEventDedupStore {
  claimEvent(record: SecurityEventDedupRecord): Promise<boolean>;
}

export interface SecurityEventSubjectContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  subject: string;
}

export interface SecurityEventAccountDisabledContext extends SecurityEventSubjectContext {
  reason?: string;
}

export interface SecurityEventTokenRevokedContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  tokenSubject: SecurityEventTokenSubject;
  matchToken(storedRefreshToken: string, tokenSubject: SecurityEventTokenSubject): Promise<boolean>;
}

export interface SecurityEventVerificationContext {
  providerId: string;
  jti: string;
  iat: number;
  eventType: string;
  state?: string;
}

export interface SecurityEventHandlers {
  onSessionsRevoked(ctx: SecurityEventSubjectContext): Promise<void>;
  onTokensRevoked(ctx: SecurityEventSubjectContext): Promise<void>;
  onTokenRevoked(ctx: SecurityEventTokenRevokedContext): Promise<void>;
  onAccountDisabled(ctx: SecurityEventAccountDisabledContext): Promise<void>;
  onAccountEnabled(ctx: SecurityEventSubjectContext): Promise<void>;
  onCredentialChangeRequired(ctx: SecurityEventSubjectContext): Promise<void>;
  onVerification?(ctx: SecurityEventVerificationContext): Promise<void>;
}

export interface HandleSecurityEventRequestOptions {
  profile: SecurityEventProviderProfile;
  audiences: string[];
  verifier?: SecurityEventTokenVerifier;
  verifierOptions?: Omit<SecurityEventTokenVerifierOptions, 'profile' | 'audiences'>;
  dedupStore?: SecurityEventDedupStore;
  dedupTtlMs?: number;
  maxBodyBytes?: number;
  handlers: SecurityEventHandlers;
  now?: () => number;
}

export declare function handleSecurityEventRequest(
  request: Request,
  options: HandleSecurityEventRequestOptions,
): Promise<Response>;
