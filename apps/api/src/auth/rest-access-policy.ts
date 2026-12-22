/**
 * `@docket/api` — fail-closed access declarations for public REST operations.
 */
import type {
  OAuthCapabilityScope,
  OAuthIssuableScope,
} from '@docket/identity-access/oauth-scope-contract';
import type { Context } from 'hono';
import { matchedRoutes, routePath } from 'hono/route';

import type { AppEnv } from '../context';
import { operationContractForRequest } from '../lib/api-operation-contract';

/** The authentication mechanism and OAuth scopes one REST operation accepts. */
export type ApiAccess =
  | { readonly kind: 'public' }
  | { readonly kind: 'session-only'; readonly stepUp?: boolean }
  | {
      readonly kind: 'session-or-oauth';
      readonly scopes: readonly OAuthCapabilityScope[];
    }
  | { readonly kind: 'share-token'; readonly header: 'X-Docket-Share-Token' }
  | { readonly kind: 'capability-token'; readonly header: 'X-Docket-Upload-Token' };

/** Human-readable descriptions for every scope the REST authorization flow can request. */
export const REST_OAUTH_SCOPE_DESCRIPTIONS: Readonly<Record<OAuthIssuableScope, string>> = {
  'work:read':
    'View workspace structure, work, comments, updates, search, saved views, schedules, calendars, time, and your notifications.',
  'work:write':
    'Create and update work, comments, plans, schedules, time records, notification read state, and published brief content.',
  'time:progress':
    'View your time categories and tracked-time totals for periods and work filters the app chooses.',
  'agents:run':
    'Start, steer, resume, and cancel Athena or agent sessions, use voice sessions, and approve or reject proposed actions.',
  'connectors:link':
    'Connect, configure, disconnect, and run integrations with other tools you use.',
  offline_access: 'Keep working on your behalf without asking you to sign in again.',
};

const SESSION_ONLY = { kind: 'session-only' } as const satisfies ApiAccess;
const WORK_READ = {
  kind: 'session-or-oauth',
  scopes: ['work:read'],
} as const satisfies ApiAccess;
const WORK_WRITE = {
  kind: 'session-or-oauth',
  scopes: ['work:write'],
} as const satisfies ApiAccess;

const WORK_READ_ROUTES: readonly string[] = [
  // Orgs
  'GET /v1/orgs',
  'HEAD /v1/orgs',
  // Tasks
  'GET /v1/orgs/:orgId/tasks',
  'GET /v1/orgs/:orgId/tasks/:id',
  'GET /v1/orgs/:orgId/tasks/:id/aggregate-detail',
  'GET /v1/orgs/:orgId/tasks/:id/subtasks',
  'GET /v1/orgs/:orgId/tasks/:id/dependencies',
  'GET /v1/orgs/:orgId/tasks/:id/activity',
  'GET /v1/orgs/:orgId/tasks/:id/attachments',
  'GET /v1/orgs/:orgId/tasks/:id/attachments/:attachmentId/download',
  'GET /v1/orgs/:orgId/tasks/:id/mentions',
  // Projects
  'GET /v1/orgs/:orgId/projects',
  'GET /v1/orgs/:orgId/projects/overview',
  'GET /v1/orgs/:orgId/projects/:id',
  'GET /v1/orgs/:orgId/projects/:id/aggregate-detail',
  'GET /v1/orgs/:orgId/projects/:id/progress',
  'GET /v1/orgs/:orgId/projects/:id/work',
  'GET /v1/orgs/:orgId/projects/:id/rollup',
  'GET /v1/orgs/:orgId/projects/:id/resources',
  'GET /v1/orgs/:orgId/projects/:id/dependencies',
  'GET /v1/orgs/:orgId/projects/:id/milestones',
  'GET /v1/orgs/:orgId/projects/:id/milestones/:milestoneId',
  'GET /v1/orgs/:orgId/projects/:id/mentions',
  // Initiatives
  'GET /v1/orgs/:orgId/initiatives',
  'GET /v1/orgs/:orgId/initiatives/overview',
  'GET /v1/orgs/:orgId/initiatives/:id',
  'GET /v1/orgs/:orgId/initiatives/:id/timeline',
  'GET /v1/orgs/:orgId/initiatives/:id/relationships',
  'GET /v1/orgs/:orgId/initiatives/:id/aggregate-detail',
  'GET /v1/orgs/:orgId/initiatives/:id/aggregate',
  'GET /v1/orgs/:orgId/initiatives/:id/labels',
  'GET /v1/orgs/:orgId/initiatives/:id/resources',
  'GET /v1/orgs/:orgId/initiatives/:id/mentions',
  // Programs
  'GET /v1/orgs/:orgId/programs',
  'GET /v1/orgs/:orgId/programs/:id',
  'GET /v1/orgs/:orgId/programs/:id/aggregate-detail',
  'GET /v1/orgs/:orgId/programs/:id/work',
  'GET /v1/orgs/:orgId/programs/:id/updates',
  'GET /v1/orgs/:orgId/programs/:id/mentions',
  // Cycles
  'GET /v1/orgs/:orgId/cycles',
  'GET /v1/orgs/:orgId/cycles/current',
  'GET /v1/orgs/:orgId/cycles/:id',
  'GET /v1/orgs/:orgId/cycles/:id/tasks',
  'GET /v1/orgs/:orgId/cycles/:id/burnup',
  // Search & Saved Views
  'GET /v1/orgs/:orgId/search',
  'GET /v1/orgs/:orgId/saved-views',
  'GET /v1/orgs/:orgId/saved-views/:id',
  // Time (personal ledger reads; share-token management remains session-only)
  'GET /v1/time/active',
  'GET /v1/time/timeline',
  'GET /v1/time/summary',
  'GET /v1/time/breakdown',
  'GET /v1/time/cycles',
  'GET /v1/time/categories',
  'GET /v1/time/submissions',
  'GET /v1/time/submissions/:id',
  'GET /v1/time/records/:id',
  // Me Calendar
  'GET /v1/me/calendar',
  'GET /v1/me/calendar/layers',
  'GET /v1/me/calendar/shares/:organizationId',
  'GET /v1/me/calendar/items',
  'GET /v1/me/calendar/items/:id',
  'GET /v1/me/calendar/items/:id/relations',
];

const WORK_WRITE_ROUTES: readonly string[] = [
  // Tasks
  'POST /v1/orgs/:orgId/tasks',
  'PATCH /v1/orgs/:orgId/tasks/:id',
  'DELETE /v1/orgs/:orgId/tasks/:id',
  'POST /v1/orgs/:orgId/tasks/reparent',
  'POST /v1/orgs/:orgId/tasks/:id/expand',
  'POST /v1/orgs/:orgId/tasks/:id/expand/undo',
  'POST /v1/orgs/:orgId/tasks/:id/state',
  'POST /v1/orgs/:orgId/tasks/:id/subtasks',
  'POST /v1/orgs/:orgId/tasks/:id/dependencies',
  'DELETE /v1/orgs/:orgId/tasks/:id/dependencies/:depId',
  'POST /v1/orgs/:orgId/tasks/:id/attachments',
  'POST /v1/orgs/:orgId/tasks/:id/attachments/upload',
  'DELETE /v1/orgs/:orgId/tasks/:id/attachments/:attachmentId',
  // Projects
  'POST /v1/orgs/:orgId/projects',
  'PATCH /v1/orgs/:orgId/projects/:id',
  'DELETE /v1/orgs/:orgId/projects/:id',
  'POST /v1/orgs/:orgId/projects/:id/labels',
  'POST /v1/orgs/:orgId/projects/:id/resources',
  'DELETE /v1/orgs/:orgId/projects/:id/resources/:resourceId',
  'POST /v1/orgs/:orgId/projects/:id/dependencies',
  'DELETE /v1/orgs/:orgId/projects/:id/dependencies/:depId',
  'POST /v1/orgs/:orgId/projects/:id/milestones',
  'PATCH /v1/orgs/:orgId/projects/:id/milestones/:milestoneId',
  'DELETE /v1/orgs/:orgId/projects/:id/milestones/:milestoneId',
  // Initiatives
  'POST /v1/orgs/:orgId/initiatives',
  'PATCH /v1/orgs/:orgId/initiatives/:id',
  'DELETE /v1/orgs/:orgId/initiatives/:id',
  'POST /v1/orgs/:orgId/initiatives/:id/labels',
  'POST /v1/orgs/:orgId/initiatives/:id/projects',
  'DELETE /v1/orgs/:orgId/initiatives/:id/projects/:projectId',
  'POST /v1/orgs/:orgId/initiatives/:id/programs',
  'DELETE /v1/orgs/:orgId/initiatives/:id/programs/:programId',
  'POST /v1/orgs/:orgId/initiatives/:id/resources',
  'DELETE /v1/orgs/:orgId/initiatives/:id/resources/:resourceId',
  // Programs
  'POST /v1/orgs/:orgId/programs',
  'PATCH /v1/orgs/:orgId/programs/:id',
  'DELETE /v1/orgs/:orgId/programs/:id',
  'POST /v1/orgs/:orgId/programs/:id/labels',
  // Cycles
  'POST /v1/orgs/:orgId/cycles/ensure',
  'POST /v1/orgs/:orgId/cycles',
  'PATCH /v1/orgs/:orgId/cycles/:id',
  'DELETE /v1/orgs/:orgId/cycles/:id',
  'POST /v1/orgs/:orgId/cycles/:id/close',
  'POST /v1/orgs/:orgId/cycles/:id/backfill',
  // Saved Views
  'POST /v1/orgs/:orgId/saved-views',
  'PATCH /v1/orgs/:orgId/saved-views/:id',
  'DELETE /v1/orgs/:orgId/saved-views/:id',
  // Time (personal ledger writes; share-token management remains session-only)
  'POST /v1/time/categories',
  'POST /v1/time/submissions',
  'POST /v1/time/records',
  'PATCH /v1/time/records/:id',
  'PUT /v1/time/records/:id/status',
  'POST /v1/time/records/:id/intervals',
  'PATCH /v1/time/records/:id/intervals/:intervalId',
  'DELETE /v1/time/records/:id',
  'POST /v1/time/records/:id/contexts',
  'DELETE /v1/time/records/:id/contexts/:contextId',
  'PUT /v1/time/records/:id/allocations',
  // Me Calendar
  'PATCH /v1/me/calendar/calendars/:id',
  'POST /v1/me/calendar/source-groups',
  'PATCH /v1/me/calendar/source-groups/:id',
  'DELETE /v1/me/calendar/source-groups/:id',
  'DELETE /v1/me/calendar/sources/:id/subscription',
  'PATCH /v1/me/calendar/layers/:id',
  'PUT /v1/me/calendar/shares/:organizationId',
  'POST /v1/me/calendar/sync',
  'POST /v1/me/calendar/events/:id/create-task',
  'POST /v1/me/calendar/items',
  'PATCH /v1/me/calendar/items/:id',
  'DELETE /v1/me/calendar/items/:id',
  'POST /v1/me/calendar/items/:id/retry-write',
  'POST /v1/me/calendar/items/:id/relations',
  'DELETE /v1/me/calendar/items/:id/relations/:relatedItemId',
  'POST /v1/me/calendar/items/:id/tasks',
  'DELETE /v1/me/calendar/items/:id/tasks/:taskId',
];

/**
 * Explicit operation access registry; every absent method and path remains session-only.
 */
export const REST_OPERATION_ACCESS: ReadonlyMap<string, ApiAccess> = new Map<string, ApiAccess>([
  ['GET /v1/config', { kind: 'public' }],
  // The opaque token is the authority: whoever holds the link may see who sent it and from where.
  ['GET /v1/invitations/:token/introduction', { kind: 'public' }],
  ['GET /v1/public/time/status', { kind: 'share-token', header: 'X-Docket-Share-Token' }],
  ...WORK_READ_ROUTES.map((key): readonly [string, ApiAccess] => [key, WORK_READ]),
  ...WORK_WRITE_ROUTES.map((key): readonly [string, ApiAccess] => [key, WORK_WRITE]),
]);

/** Return the exact operation policy, defaulting unknown operations to session-only. */
export function accessForOperation(method: string, path: string): ApiAccess {
  return REST_OPERATION_ACCESS.get(`${method.toUpperCase()} ${path}`) ?? SESSION_ONLY;
}

/** Select access from the matched operation contract, route pattern, or literal path. */
export function accessForRequest(context: Context<AppEnv>): ApiAccess {
  const contract = operationContractForRequest(context);
  if (contract) return contract.access;

  const method = context.req.method.toUpperCase();
  for (const route of matchedRoutes(context)) {
    if (route.method === method || (method === 'HEAD' && route.method === 'GET')) {
      const matched = REST_OPERATION_ACCESS.get(`${method} ${route.path}`);
      if (matched) return matched;
    }
  }

  return (
    REST_OPERATION_ACCESS.get(`${method} ${routePath(context)}`) ??
    accessForOperation(method, context.req.path)
  );
}
