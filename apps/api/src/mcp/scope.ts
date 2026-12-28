/**
 * `@docket/api` — the MCP OAuth scope layer (mcp-surface.md §2.2/§2.6/§3.2).
 *
 * @remarks
 * This is the FIRST of the two mandatory authorization layers on the MCP surface. The
 * access token carries a flat, global set of the five Docket scopes
 * (`work:read`/`work:write`/`time:progress`/`agents:run`/`connectors:link`). Each tool/resource declares
 * the scope its operation requires; {@link requireScope} verifies the token carries it
 * BEFORE the per-org {@link import('@docket/authz').canActor} grant check runs.
 *
 * Scope is **necessary but not sufficient** (§2.2): a token with `work:write` still hits
 * the grant gate, and a token without `work:write` can never mutate even if the Actor
 * holds `contribute`. A missing scope throws {@link InsufficientScopeError}, which the
 * tool/result layer surfaces as `isError:true` (so the model self-corrects) and the HTTP
 * handler surfaces as a 403 `insufficient_scope` step-up challenge (§2.6) — the exact path
 * by which a read-only agent escalates to write.
 */
import {
  type McpCapabilityScope,
  OAUTH_ISSUABLE_SCOPES,
  OFFLINE_ACCESS_SCOPE as ISSUABLE_OFFLINE_ACCESS_SCOPE,
} from '@docket/identity-access/oauth-scope-contract';

import { InsufficientScopeError } from '../error';

/**
 * One of the five flat, global Docket MCP scopes (mcp-surface.md §2.2).
 *
 * @remarks
 * An alias for `domain packages`' {@link McpCapabilityScope} rather than a second literal union:
 * the capability set is declared once, next to the issuable set the authorization server is
 * built from, so the resource server cannot come to enforce a scope the AS cannot issue (or
 * vice versa). The local name is kept because every call site in this app spells it `McpScope`.
 */
export type McpScope = McpCapabilityScope;

/**
 * The complete, ordered Docket MCP capability scope set.
 *
 * @remarks
 * Derived from `domain packages`' `OAUTH_ISSUABLE_SCOPES` minus {@link OFFLINE_ACCESS_SCOPE}, so
 * this is the issuable set with the one non-capability scope removed rather than an independent
 * list that has to be kept in step by hand. The type predicate is what keeps `offline_access`
 * out of {@link McpScope} — see {@link OFFLINE_ACCESS_SCOPE} for why that separation matters.
 */
export const MCP_SCOPES: readonly McpScope[] = OAUTH_ISSUABLE_SCOPES.filter(
  (scope): scope is McpScope => scope !== ISSUABLE_OFFLINE_ACCESS_SCOPE,
);

/**
 * The OAuth scope that makes the Authorization Server mint a refresh token.
 *
 * @remarks
 * Deliberately NOT an {@link McpScope}: it gates nothing on the resource server, so it must
 * never be assignable into {@link TOOL_SCOPE}, {@link RESOURCE_READ_SCOPE}, or
 * {@link requireScope}. It matters here only because `oauthProvider()` issues a refresh token
 * *only* when the granted set contains it — a client that consents without it gets a
 * 15-minute connection and no renewal path.
 */
export const OFFLINE_ACCESS_SCOPE = ISSUABLE_OFFLINE_ACCESS_SCOPE;

/**
 * Everything a connecting client is asked to consent to, in one screen: the five capability
 * scopes plus `offline_access` (mcp-surface.md §2.3/§2.6).
 *
 * @remarks
 * Advertised in the PRM `scopes_supported`, in both `WWW-Authenticate` challenges, and — via
 * `oauthProvider({ scopes })` — in the AS metadata document. Those sources describe the
 * same authorization request and must not disagree: a client that intersects them would drop
 * whatever one of them omits, which is precisely how a connector ends up read-only or
 * non-renewable.
 *
 * It is now literally the same array `oauthProvider({ scopes })` is configured from and the same
 * one the consent screen writes copy for, rather than a fifth hand-maintained copy of it.
 */
export const CONNECT_SCOPES: readonly string[] = OAUTH_ISSUABLE_SCOPES;

/**
 * The scope each MCP tool requires (mcp-surface.md §3.2 quick-reference table).
 *
 * @remarks
 * Read tools (`list_work`/`find`) need only `work:read`; mutations need `work:write`;
 * agent-lifecycle tools need `agents:run`; connector tools need `connectors:link`. Keyed
 * by the registered tool name so {@link requireScope} can be called uniformly.
 */
export const TOOL_SCOPE: Readonly<Record<string, McpScope>> = {
  // work:write — work-layer mutations
  comment: 'work:write',
  upload_resource: 'work:write',
  manage_upload: 'work:write',
  attach_resource: 'work:write',
  report_status: 'work:write',
  upload_deliverable: 'work:write',
  create_deliverable_upload_session: 'work:write',
  discard_deliverable: 'work:write',
  list_deliverables: 'work:read',
  capture: 'work:write',
  update: 'work:write',
  organize: 'work:write',
  link: 'work:write',
  archive: 'work:write',
  // Listed at `work:read` so a read-only token reaches `action: 'list'`; the handler requires
  // `work:write` for `define`.
  define_labels: 'work:read',
  define_template: 'work:write',
  define_process: 'work:write',
  schedule_process: 'work:write',
  repeat_task: 'work:write',
  manage_work_schedule: 'work:write',
  plan_day: 'work:write',
  view_workload: 'work:read',
  view_work_graph: 'work:read',
  plan_start: 'work:read',
  plan_read: 'work:read',
  plan_draft: 'work:read',
  plan_commit: 'work:write',
  // Listed at `work:read` so a read-only token reaches focus/preferences/schedule reads; handler
  // enforces `work:write` for mutations.
  weekly_plan: 'work:read',
  // Listed at `work:read` so a read-only token reaches start/check-ins/review reads; handler
  // enforces `work:write` for mutations.
  day_loop: 'work:read',
  // Listed at `work:read` so a read-only token reaches `list`; the handler requires `work:write`
  // for `archive`.
  plans: 'work:read',
  acknowledge_directive: 'work:write',
  send_email: 'work:write',
  undo: 'work:write',
  // The timer's read actions (`status`, `segments`) narrow to `work:read` inside the handler;
  // the map records the strictest scope the tool can require.
  track: 'work:write',
  time_goal_progress: 'time:progress',
  time_goal_categories: 'time:progress',
  // Listed at `work:read` so a read-only token reaches `list`; the handler requires `work:write`
  // for create, update, and delete.
  milestones: 'work:read',
  // Listed at `work:read` so a read-only token reaches `find`; the handler requires `work:write`
  // for add and update.
  people: 'work:read',
  pause_athena_assignment_trigger: 'work:write',
  remove_athena_assignment_trigger: 'work:write',
  // The agent work queue claims and closes tasks, and Import from chat drafts a plan.
  next_work: 'work:write',
  submit_work: 'work:write',
  attach_session_context: 'work:write',
  import_work: 'work:write',
  // connectors:link — external linking
  link_external: 'connectors:link',
  // agents:run — agent session lifecycle
  run_agent: 'agents:run',
  manage_session: 'agents:run',
  review_work_destination: 'agents:run',
  // work:read — reads exposed as tools
  list_work: 'work:read',
  list_my_deliverable_drafts: 'work:read',
  list_templates: 'work:read',
  browse_work_templates: 'work:read',
  // Preview/reconcile are reads; the handler requires work:write only when keeping copies.
  copy_work_templates: 'work:read',
  list_work_schedules: 'work:read',
  find: 'work:read',
  list_resources: 'work:read',
  get_resources: 'work:read',
  get: 'work:read',
  get_tasks: 'work:read',
  get_projects: 'work:read',
  get_programs: 'work:read',
  get_initiatives: 'work:read',
  get_cycles: 'work:read',
  get_teams: 'work:read',
  get_updates: 'work:read',
  get_comments: 'work:read',
  get_sessions: 'work:read',
  get_agents: 'work:read',
  get_views: 'work:read',
  get_organizations: 'work:read',
  brief: 'work:read',
  retrospect: 'work:read',
  workspaces: 'work:read',
  // Skills read no workspace data, but every connecting client consents to `work:read`, and a
  // time-only token is held to `work:read` for unlisted tools anyway.
  get_skill: 'work:read',
} as const;

/** The scope every `docket://` resource read requires (all reads are `work:read`). */
export const RESOURCE_READ_SCOPE: McpScope = 'work:read';

/**
 * Assert the caller's token carries `required`, or throw {@link InsufficientScopeError}.
 *
 * @remarks
 * The scope gate that runs BEFORE every grant check. `scopes` is the verified token's
 * scope set ({@link import('./auth').McpContext.scopes}). When the token was resolved
 * from a first-party cookie session (no OAuth scopes), {@link import('./auth').McpContext}
 * carries the full scope set, so this is a no-op for them — the grant layer still gates.
 *
 * @param scopes - The verified scopes on the caller's token.
 * @param required - The scope the operation needs.
 * @throws {InsufficientScopeError} When `required` is not present in `scopes`.
 */
export function requireScope(scopes: readonly string[], required: McpScope): void {
  if (!hasScope(scopes, required)) throw new InsufficientScopeError(required);
}

/** A general work reader already has access to tracked time and its aggregates. */
export function hasScope(scopes: readonly string[], required: McpScope): boolean {
  return (
    scopes.includes(required) || (required === 'time:progress' && scopes.includes('work:read'))
  );
}

/**
 * Build the §2.6 401 `WWW-Authenticate` challenge (no/invalid token).
 *
 * @remarks
 * Points the client at the Protected Resource Metadata document so it can discover the
 * Authorization Server and run the connect→discover→consent flow, and advertises the full
 * {@link CONNECT_SCOPES} set so the client asks for everything Docket offers in ONE consent
 * screen rather than connecting read-only and discovering later that it cannot write.
 *
 * Advertising `offline_access` here stretches RFC 6750 §3, which defines the `scope`
 * attribute as the scope *required* to access the resource — `offline_access` is not. It is
 * included deliberately: this challenge is the only signal Docket controls that reaches an
 * MCP client BEFORE it builds its authorize URL, and a client that omits `offline_access`
 * gets no refresh token, so its connection dies 15 minutes later with no recovery short of a
 * manual reconnect. A slightly over-broad hint is much cheaper than that.
 *
 * @param resourceMetadataUrl - The absolute PRM URL (`/.well-known/oauth-protected-resource/mcp`).
 * @returns the full `Bearer …` challenge value.
 */
export function challenge401(resourceMetadataUrl: string): string {
  return `Bearer resource_metadata="${resourceMetadataUrl}", scope="${CONNECT_SCOPES.join(' ')}"`;
}

/**
 * Build the §2.6 403 `insufficient_scope` step-up challenge for a runtime scope failure.
 *
 * @remarks
 * Uses the spec's "recommended approach": the `scope` parameter lists the already-granted
 * scopes PLUS the newly-required one, deduped and stably ordered, so the client can
 * step-up authorize for the union in one round-trip.
 *
 * Filters {@link CONNECT_SCOPES}, not {@link MCP_SCOPES}, so that `offline_access` is carried
 * forward when — and only when — the token already holds it. Do not "simplify" this back to
 * `MCP_SCOPES`: dropping it would make the stepped-up token non-renewable, silently trading a
 * durable connection for a 15-minute one every time a client escalates.
 *
 * @param resourceMetadataUrl - The absolute PRM URL.
 * @param required - The scope the operation needs.
 * @param granted - The scopes the token already carries.
 * @returns the full `Bearer error="insufficient_scope" …` challenge value.
 */
export function challenge403(
  resourceMetadataUrl: string,
  required: McpScope,
  granted: readonly string[],
): string {
  const needed = CONNECT_SCOPES.filter((s) => s === required || granted.includes(s));
  return [
    'Bearer error="insufficient_scope"',
    `scope="${needed.join(' ')}"`,
    `resource_metadata="${resourceMetadataUrl}"`,
    `error_description="This operation requires the '${required}' scope"`,
  ].join(', ');
}
