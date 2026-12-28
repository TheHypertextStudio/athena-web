/**
 * `@docket/api` — the Hono environment bindings (`Variables`) shared by every route.
 */
import type { auth } from '@docket/auth';
import type { OAuthCapabilityScope } from '@docket/identity-access/oauth-scope-contract';
import type { RequestIdVariables } from 'hono/request-id';

import type { IdempotencyClaim } from './lib/idempotency';

/** The Better Auth session result (`{ session, user }` or null). */
export type AuthSession = Awaited<ReturnType<typeof auth.api.getSession>>;

/** The live Better Auth user shape carried by either supported caller kind. */
export type AuthUser = NonNullable<AuthSession>['user'];

/** The real persisted session record carried only by a cookie caller. */
export type AuthSessionRecord = NonNullable<AuthSession>['session'];

/** The one authenticated identity selected for a public or staff request. */
export type CallerPrincipal =
  | {
      readonly kind: 'session';
      readonly userId: string;
      readonly user: AuthUser;
      readonly session: AuthSessionRecord;
    }
  | {
      readonly kind: 'oauth';
      readonly userId: string;
      readonly user: AuthUser;
      readonly clientId: string;
      /** The name the client registered with, when it gave one. Attribution only. */
      readonly clientName?: string | null;
      readonly scopes: readonly OAuthCapabilityScope[];
    };

/** The service-operator staff tiers, in ascending privilege rank. */
export type StaffRole = 'support' | 'finance' | 'superadmin';

/** The resolved staff context set by {@link staffMiddleware} for `/admin/*` routes. */
export interface StaffCtx {
  /** The `staff_user` row id (the operator's staff record). */
  readonly staffUserId: string;
  /** The underlying global `user` id the staff record is keyed to. */
  readonly userId: string;
  /** The operator's staff tier (support → finance → superadmin). */
  readonly role: StaffRole;
}

/** The resolved org-scoped actor context set by the org-context middleware. */
export interface ActorCtx {
  /** The active organization id (from the route path). */
  readonly orgId: string;
  /** The caller's human Actor id within that org. */
  readonly actorId: string;
  /** The actor's role id, if any. */
  readonly roleId: string | null;
  /** The capabilities the actor's role confers org-wide. */
  readonly capabilities: readonly string[];
  /** Whether this is the caller's baseline personal workspace. */
  readonly isPersonal?: boolean;
}

/** Active support-impersonation context resolved on product requests. */
export interface ActiveImpersonationCtx {
  readonly id: string;
  readonly staffUserId: string;
  readonly operatorUserId: string;
  readonly targetUserId: string;
  readonly targetLabel: string;
  readonly expiresAt: string;
}

/** Per-request Hono context variables populated by API middleware. */
export interface AppVariables {
  /** The authenticated session, or null. */
  session: AuthSession;
  /** The selected cookie or OAuth caller, or null on anonymous/control requests. */
  principal: CallerPrincipal | null;
  /** Active operator impersonation on `/v1/*` requests, or null. */
  impersonation?: ActiveImpersonationCtx | null;
  /** The org-scoped actor context (set on `/orgs/:orgId/*`). */
  actorCtx: ActorCtx;
  /** The service-operator staff context (set on `/admin/*`). */
  staffCtx: StaffCtx;
  /** The caller-owned retry record claimed by the idempotency middleware. */
  idempotencyClaim?: IdempotencyClaim;
  /** Whether the route completed that retry record inside its domain transaction. */
  idempotencyCompleted?: boolean;
}

/** The Hono generic for Docket routes: the session + (within org routes) the actor context. */
export interface AppEnv {
  Variables: RequestIdVariables & AppVariables;
}
