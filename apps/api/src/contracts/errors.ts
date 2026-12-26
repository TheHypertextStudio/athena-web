/**
 * `domain packages` — the RFC 9457 problem model.
 *
 * @remarks
 * Every API error is emitted as `application/problem+json` shaped like {@link Problem},
 * carrying a closed {@link ProblemCode} the client can switch on (in addition to the
 * HTTP status).
 */
import { z } from 'zod';

/** The closed set of machine-readable error codes clients may branch on. */
export const ProblemCode = z
  .enum([
    'unsupported_api_version',
    'validation_error',
    'unauthorized',
    'insufficient_scope',
    'forbidden',
    'not_found',
    'conflict',
    'accepted_plan_requires_revision',
    'defer_reason_required',
    'cadence_changed',
    'blueprint_limit',
    'blueprint_loop',
    'blueprint_prerequisite',
    'blueprint_destination_required',
    'blueprint_invalid',
    'blueprint_incomplete_capture',
    'blueprint_preview_stale',
    'image_in_use',
    'identity_in_use',
    'external_identity_mismatch',
    'account_selection_required',
    'linear_workspace_already_connected',
    'linear_write_scope_required',
    'calendar_source_scope_required',
    'calendar_source_protected',
    'calendar_source_writes_pending',
    'calendar_source_removal_failed',
    'task_already_linked',
    'idempotency_key_reuse',
    'dependency_cycle',
    'last_owner_guard',
    'current_session',
    'self_escalation',
    'personal_org_no_invites',
    'reauth_required',
    'rate_limited',
    'geocoding_unavailable',
    'deletion_blocked',
    'card_required',
    'billing_frozen',
    'billing_customer_missing',
    'billing_unavailable',
    'phone_verification_unavailable',
    'checkout_pending',
    'subscription_exists',
    'discount_application_pending',
    'discount_award_conflict',
    'billing_provider_sync_failed',
    'billing_grace_expired',
    'product_required',
    'agent_plan_required',
    'domain_already_claimed',
    'public_name_taken',
    'method_not_allowed',
    'not_acceptable',
    'payload_too_large',
    'precondition_failed',
    'unsupported_media_type',
    'lattice_unavailable',
    'credential_reauth_required',
    'connector_unavailable',
    'internal',
  ])
  .describe(
    [
      'The closed, machine-readable error taxonomy clients switch on (alongside the HTTP status).',
      '',
      '- `validation_error` (HTTP 422): request body/params/query failed schema validation; the failing fields and their stable reason codes are in `fieldErrors`.',
      '- `unauthorized` (HTTP 401): no session or an invalid/expired one — sign in.',
      '- `insufficient_scope` (HTTP 403): a valid OAuth token lacks the named `requiredScope`.',
      '- `forbidden` (HTTP 403): authenticated but lacks the required capability/grant (or, for MCP tokens, the required OAuth scope).',
      '- `not_found` (HTTP 404): the resource does not exist, or is hidden by existence-hiding from a caller who may not see it.',
      '- `conflict` (HTTP 409): the request conflicts with current state (e.g. a non-runnable agent session, a duplicate, an already-consumed invitation).',
      '- `accepted_plan_requires_revision` (HTTP 409): preview and confirm a daily-plan revision before changing accepted work.',
      '- `defer_reason_required` (HTTP 409): this task has been deferred twice before; send the request again with a reason.',
      '- `image_in_use` (HTTP 409): saved prose still references an uploaded image, so its bytes cannot be removed.',
      '- `identity_in_use` (HTTP 409): a linked identity still funds one or more external connections and must not be removed.',
      '- `external_identity_mismatch` (HTTP 409): an external Athena continuation does not match an identity linked by the current user.',
      '- `account_selection_required` (HTTP 409): a legacy unbound integration has multiple eligible identities; the user must choose one.',
      '- `linear_workspace_already_connected` (HTTP 409): the Linear workspace already has a connection in this Docket organization.',
      '- `linear_write_scope_required` (HTTP 409): enabling Linear write-back requires reconnecting with the write scope.',
      '- `calendar_source_scope_required` (HTTP 409): removing an upstream calendar subscription requires incremental provider consent.',
      '- `calendar_source_protected` (HTTP 409): the calendar is primary, owned, or otherwise cannot be removed as a subscription.',
      '- `calendar_source_writes_pending` (HTTP 409): pending writes or unresolved conflicts must finish before the calendar source can be removed.',
      '- `calendar_source_removal_failed` (HTTP 503): the provider did not confirm source removal, so local state remains unchanged.',
      '- `task_already_linked` (HTTP 409): a more specific conflict — the task is already linked to the target relationship being created.',
      '- `idempotency_key_reuse` (HTTP 422): an `Idempotency-Key` was replayed with a different request payload than the original.',
      '- `dependency_cycle` (HTTP 409): the requested dependency edge would introduce a cycle in the task graph.',
      '- `last_owner_guard` (HTTP 409): the change would leave an org/resource with no owner (e.g. removing or demoting the last owner).',
      '- `current_session` (HTTP 409): the target is the session making this very request — sign out instead of revoking it here.',
      '- `self_escalation` (HTTP 403): an actor attempted to raise its own privileges, which is never permitted.',
      '- `personal_org_no_invites` (HTTP 409): the target is a single-member personal workspace, which cannot issue invitations.',
      '- `reauth_required` (HTTP 401): the caller is signed in but the session is too old for this high-risk action — re-verify (passkey step-up) and retry; do NOT treat as a sign-out.',
      '- `rate_limited` (HTTP 429): this credential has made too many requests in its current window — wait and retry.',
      '- `geocoding_unavailable` (HTTP 503): saved-place address search is unavailable — retry without exposing provider details.',
      '- `deletion_blocked` (HTTP 409): account deletion is blocked by unresolved sole-owner shared orgs that must be transferred or deleted first.',
      '- `card_required` (HTTP 402): the action needs payment details / an active subscription that is not on file.',
      "- `billing_frozen` (HTTP 402): the org's billing lifecycle currently blocks writes (e.g. past-due/export-window) — reads still work.",
      '- `billing_unavailable` (HTTP 503): Docket has paused new Checkout sessions and discount applications while existing billing remains available.',
      '- `phone_verification_unavailable` (HTTP 503): Docket cannot start or resend a phone verification for this account right now.',
      '- `product_required` (HTTP 402): the requested capability requires an active organization product.',
      '- `agent_plan_required` (HTTP 402): legacy compatibility code for clients that predate product-based access.',
      '- `domain_already_claimed` (HTTP 409): the custom domain is already claimed by a workspace, so it cannot be claimed again — one host belongs to exactly one workspace.',
      '- `public_name_taken` (HTTP 409): the requested public name (a workspace name or a brief path) is already in use or is a reserved system name.',
      '- `method_not_allowed` (HTTP 405): the path exists but does not support this method; the `Allow` response header lists the methods it does support.',
      '- `not_acceptable` (HTTP 406): the request `Accept` header excludes every media type this endpoint can produce. Every endpoint here answers `application/json` (errors as `application/problem+json`), so accept one of those or omit the header.',
      '- `payload_too_large` (HTTP 413): the request body is larger than this API will read. Upload a smaller file, or split the request.',
      '- `unsupported_media_type` (HTTP 415): the request body arrived under a `Content-Type` the endpoint does not read. Send `application/json` for a JSON body, or `multipart/form-data` where a file is expected.',
      '- `precondition_failed` (HTTP 412): the `If-Match` entity tag did not match the current representation, so the write was refused to avoid overwriting a concurrent change — re-read the resource and retry against the new `ETag`.',
      '- `lattice_unavailable` (HTTP 503): the selected personal runtime cannot serve this Athena turn. Wake the computer or reconnect Lovelace in Settings, then retry.',
      '- `credential_reauth_required` (HTTP 409): the stored credential for this integration can no longer be unlocked and must be reconnected in Settings.',
      '- `connector_unavailable` (HTTP 409): this deployment does not offer new connections to that service yet; connections that already exist keep working.',
      '- `internal` (HTTP 500): an unexpected server error; safe to retry.',
    ].join('\n'),
  );
/** A machine-readable error code. */
export type ProblemCode = z.infer<typeof ProblemCode>;

/** Public recovery action associated with a stable problem code. */
export type ProblemRecovery =
  'sign_in' | 'reauthenticate' | 'retry' | 'review' | 'billing' | 'reconnect' | 'return';

/**
 * Public, application-owned summaries for every problem code.
 *
 * @remarks
 * These strings are deliberately derived from the closed code taxonomy, never from a thrown
 * `Error.message`. Server exceptions often contain configuration keys, provider payloads, SQL
 * details, or operator instructions; none of those are user interface copy. HTTP and MCP problem
 * renderers must use this catalog while retaining the original exception only for diagnostics.
 */
export const PUBLIC_PROBLEM_TITLES = {
  unsupported_api_version: 'The requested API version is not supported.',
  validation_error: 'Some information needs attention.',
  unauthorized: 'Sign in required.',
  insufficient_scope: 'This access token needs another permission.',
  forbidden: "You don't have permission to do that.",
  not_found: 'That item could not be found.',
  conflict: 'That change conflicts with the current state.',
  accepted_plan_requires_revision: 'Revise the accepted daily plan to make this change.',
  defer_reason_required: 'Give a reason to defer this task again.',
  cadence_changed: 'Cycle settings changed. Refresh and try again.',
  blueprint_limit: 'A template can create at most 500 work items.',
  blueprint_loop: 'Remove the template loop before continuing.',
  blueprint_prerequisite: 'Select the required parent or prerequisite work.',
  blueprint_destination_required: 'Choose a team for the generated tasks.',
  blueprint_invalid: 'Review the template children and timing.',
  blueprint_incomplete_capture: 'All selected work must be available to save this template.',
  blueprint_preview_stale: 'The template preview changed. Review it again.',
  image_in_use: 'That image is still used in saved content.',
  identity_in_use: 'That connected account is still in use.',
  external_identity_mismatch: 'Connect the account that opened this Athena session.',
  account_selection_required: 'Choose an account to continue.',
  linear_workspace_already_connected: 'That Linear workspace is already connected.',
  linear_write_scope_required: 'Reconnect Linear with write access to enable two-way sync.',
  calendar_source_scope_required: 'Connect this account with calendar-list access to continue.',
  calendar_source_protected: 'This calendar cannot be removed from its account.',
  calendar_source_writes_pending: 'Resolve pending calendar changes before removing this source.',
  calendar_source_removal_failed: 'The calendar provider did not remove this source.',
  task_already_linked: 'That task is already linked.',
  idempotency_key_reuse: 'That request conflicts with an earlier attempt.',
  dependency_cycle: 'That dependency would create a cycle.',
  last_owner_guard: 'Every workspace must retain an owner.',
  current_session: 'The current session cannot be revoked here.',
  self_escalation: 'You cannot raise your own access level.',
  personal_org_no_invites: 'Personal workspaces cannot invite members.',
  reauth_required: 'Verify your identity to continue.',
  rate_limited: 'Too many requests. Try again shortly.',
  geocoding_unavailable: 'Address search is unavailable.',
  deletion_blocked: 'Resolve workspace ownership before deleting your account.',
  card_required: 'Payment details are required to continue.',
  billing_frozen: 'Billing currently prevents this change.',
  billing_customer_missing: 'Billing needs staff attention before you can continue.',
  billing_unavailable: 'New billing changes are paused.',
  phone_verification_unavailable: 'Phone verification is not available right now.',
  checkout_pending: 'Docket is already preparing Checkout.',
  subscription_exists: 'Docket Pro is already active for this workspace.',
  discount_application_pending: 'This workspace already has a discount application in review.',
  discount_award_conflict: 'This workspace already has a discount award.',
  billing_provider_sync_failed: 'Docket could not confirm this billing change.',
  billing_grace_expired: 'The payment recovery period has ended.',
  product_required: 'Docket Pro is required for this action.',
  agent_plan_required: 'Docket Pro is required to use Athena.',
  domain_already_claimed: 'That domain is already claimed by a workspace.',
  public_name_taken: 'That name is already taken.',
  method_not_allowed: 'That action is not available on this address.',
  not_acceptable: 'That response format is not available.',
  payload_too_large: 'That is too large to upload.',
  precondition_failed: 'Someone else changed this first.',
  unsupported_media_type: 'That file or format cannot be read.',
  lattice_unavailable: 'Your Lattice computer is unavailable.',
  credential_reauth_required: 'Reconnect this integration to continue.',
  connector_unavailable: 'This connection is not available yet.',
  internal: 'Something went wrong on our side.',
} as const satisfies Record<ProblemCode, string>;

/** Occurrence-safe consequences for the public problem reference. */
export const PUBLIC_PROBLEM_SUMMARIES = {
  unsupported_api_version:
    'Send the current Docket-Version value or omit the header to use the current contract.',
  validation_error: 'One or more fields could not be accepted.',
  unauthorized: 'Docket could not find a valid session for this request.',
  insufficient_scope: 'Authorize the required scope and retry with the replacement access token.',
  forbidden: 'Your account does not have the required access.',
  not_found: 'The address may be wrong, or the item may no longer be available.',
  conflict: 'The requested change no longer matches the saved state.',
  accepted_plan_requires_revision:
    'Preview the change in the daily planner and confirm the revised plan.',
  defer_reason_required: 'Choose why the task is moving, then defer it.',
  cadence_changed: 'The team cadence changed after you loaded it.',
  blueprint_limit: 'Reduce the expanded template tree before creating work.',
  blueprint_loop: 'A nested template, dependency or timing rule points back to itself.',
  blueprint_prerequisite: 'Optional selections must include the work they depend on.',
  blueprint_destination_required: 'Generated Tasks need an authorized destination team.',
  blueprint_invalid: 'The selected blueprint does not satisfy the work-template rules.',
  blueprint_incomplete_capture:
    'A faithful template cannot omit inaccessible or oversized selected work.',
  blueprint_preview_stale:
    'Review current template versions, permissions, choices and dates before accepting.',
  image_in_use: 'Remove the image from saved content before deleting it.',
  identity_in_use: 'At least one connection still depends on this account.',
  external_identity_mismatch: 'The linked account does not match this external Athena request.',
  account_selection_required: 'More than one connected account can handle this request.',
  linear_workspace_already_connected:
    'That Linear workspace belongs to an existing Docket connection.',
  linear_write_scope_required: 'The current Linear connection cannot update Linear.',
  calendar_source_scope_required: 'The current calendar grant cannot change source membership.',
  calendar_source_protected: 'Primary and owner-managed calendars must stay on their accounts.',
  calendar_source_writes_pending: 'This source still has changes that could be lost.',
  calendar_source_removal_failed: 'No local calendar data changed. Try the removal again.',
  task_already_linked: 'Docket already has this relationship.',
  idempotency_key_reuse: 'The same request key was used with different information.',
  dependency_cycle: 'The requested link would make the task depend on itself.',
  last_owner_guard: 'This change would leave the workspace without an owner.',
  current_session: 'The session making this request must remain active.',
  self_escalation: 'People cannot grant themselves more access.',
  personal_org_no_invites: 'A personal workspace has one member.',
  reauth_required: 'The current session is too old for this sensitive action.',
  rate_limited: 'Too many requests. Try again shortly.',
  geocoding_unavailable: 'Docket could not complete the address lookup. Try again shortly.',
  deletion_blocked: 'You still own a shared workspace that must be transferred or deleted.',
  card_required: 'Docket cannot start this purchase without payment details.',
  billing_frozen: 'Past-due or canceled billing currently blocks this change.',
  billing_customer_missing: 'Docket could not match this workspace to one Stripe customer.',
  billing_unavailable: 'Docket has paused new purchases and discount applications.',
  phone_verification_unavailable: 'No verification request was created. Try again later.',
  checkout_pending: 'Another Checkout request for this workspace is still in progress.',
  subscription_exists: 'This workspace already has a current Docket Pro subscription.',
  discount_application_pending: 'Docket must finish the current application before another starts.',
  discount_award_conflict: 'Discounts cannot stack on one workspace.',
  billing_provider_sync_failed: 'Stripe did not confirm the requested billing change.',
  billing_grace_expired: 'Shared work is read-only until payment recovers.',
  product_required: 'This organization does not have Docket Pro.',
  agent_plan_required: 'This organization does not have Docket Pro.',
  domain_already_claimed: 'Another workspace already uses this domain.',
  public_name_taken: 'Another public page already uses this address.',
  method_not_allowed: 'This address does not accept the requested method.',
  not_acceptable: 'This address cannot return the requested response format.',
  payload_too_large: 'The request exceeds the upload limit.',
  precondition_failed: 'The saved item changed after you last loaded it.',
  unsupported_media_type: 'This address cannot read the request content type.',
  lattice_unavailable:
    'Wake the selected computer or reconnect Lovelace in Settings, then try again.',
  credential_reauth_required:
    'The stored credential for this integration expired or was rotated. Reconnect it in Settings.',
  connector_unavailable:
    'Docket does not offer new connections to this service yet. Existing connections keep working.',
  internal: 'Docket could not complete the request.',
} as const satisfies Record<ProblemCode, string>;

/** Return the safe public summary for a machine-readable problem code. */
export function publicProblemTitle(code: ProblemCode): string {
  return PUBLIC_PROBLEM_TITLES[code];
}

/** Occurrence-safe public definition used by the stable problem-help pages. */
export interface ProblemDefinition {
  readonly code: ProblemCode;
  readonly status: number;
  readonly title: string;
  readonly summary: string;
  readonly recovery: ProblemRecovery;
}

/** The recovery action for each problem code. */
const PROBLEM_RECOVERY: Record<ProblemCode, ProblemRecovery> = {
  unsupported_api_version: 'review',
  validation_error: 'review',
  unauthorized: 'sign_in',
  insufficient_scope: 'reconnect',
  forbidden: 'review',
  not_found: 'return',
  conflict: 'review',
  accepted_plan_requires_revision: 'review',
  defer_reason_required: 'review',
  cadence_changed: 'retry',
  blueprint_limit: 'review',
  blueprint_loop: 'review',
  blueprint_prerequisite: 'review',
  blueprint_destination_required: 'review',
  blueprint_invalid: 'review',
  blueprint_incomplete_capture: 'review',
  blueprint_preview_stale: 'retry',
  image_in_use: 'review',
  identity_in_use: 'review',
  external_identity_mismatch: 'reconnect',
  account_selection_required: 'review',
  linear_workspace_already_connected: 'review',
  linear_write_scope_required: 'reconnect',
  calendar_source_scope_required: 'reconnect',
  calendar_source_protected: 'review',
  calendar_source_writes_pending: 'review',
  calendar_source_removal_failed: 'retry',
  task_already_linked: 'review',
  idempotency_key_reuse: 'retry',
  dependency_cycle: 'review',
  last_owner_guard: 'review',
  current_session: 'return',
  self_escalation: 'review',
  personal_org_no_invites: 'review',
  reauth_required: 'reauthenticate',
  rate_limited: 'retry',
  geocoding_unavailable: 'retry',
  deletion_blocked: 'review',
  card_required: 'billing',
  billing_frozen: 'billing',
  billing_customer_missing: 'billing',
  billing_unavailable: 'retry',
  phone_verification_unavailable: 'retry',
  checkout_pending: 'retry',
  subscription_exists: 'billing',
  discount_application_pending: 'review',
  discount_award_conflict: 'review',
  billing_provider_sync_failed: 'retry',
  billing_grace_expired: 'billing',
  product_required: 'billing',
  agent_plan_required: 'billing',
  domain_already_claimed: 'review',
  public_name_taken: 'review',
  method_not_allowed: 'return',
  not_acceptable: 'review',
  payload_too_large: 'review',
  precondition_failed: 'retry',
  unsupported_media_type: 'review',
  lattice_unavailable: 'retry',
  credential_reauth_required: 'reconnect',
  connector_unavailable: 'return',
  internal: 'retry',
};

/** HTTP status for each stable problem code. */
const PROBLEM_STATUS: Record<ProblemCode, number> = {
  unsupported_api_version: 400,
  validation_error: 422,
  unauthorized: 401,
  insufficient_scope: 403,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  accepted_plan_requires_revision: 409,
  defer_reason_required: 409,
  cadence_changed: 409,
  blueprint_limit: 422,
  blueprint_loop: 422,
  blueprint_prerequisite: 422,
  blueprint_destination_required: 422,
  blueprint_invalid: 422,
  blueprint_incomplete_capture: 422,
  blueprint_preview_stale: 409,
  image_in_use: 409,
  identity_in_use: 409,
  external_identity_mismatch: 409,
  account_selection_required: 409,
  linear_workspace_already_connected: 409,
  linear_write_scope_required: 409,
  calendar_source_scope_required: 409,
  calendar_source_protected: 409,
  calendar_source_writes_pending: 409,
  calendar_source_removal_failed: 503,
  task_already_linked: 409,
  idempotency_key_reuse: 422,
  dependency_cycle: 409,
  last_owner_guard: 409,
  current_session: 409,
  self_escalation: 403,
  personal_org_no_invites: 409,
  reauth_required: 401,
  rate_limited: 429,
  geocoding_unavailable: 503,
  deletion_blocked: 409,
  card_required: 402,
  billing_frozen: 402,
  billing_customer_missing: 409,
  billing_unavailable: 503,
  phone_verification_unavailable: 503,
  checkout_pending: 409,
  subscription_exists: 409,
  discount_application_pending: 409,
  discount_award_conflict: 409,
  billing_provider_sync_failed: 409,
  billing_grace_expired: 402,
  product_required: 402,
  agent_plan_required: 402,
  domain_already_claimed: 409,
  public_name_taken: 409,
  method_not_allowed: 405,
  not_acceptable: 406,
  payload_too_large: 413,
  precondition_failed: 412,
  unsupported_media_type: 415,
  lattice_unavailable: 503,
  credential_reauth_required: 409,
  connector_unavailable: 409,
  internal: 500,
};

/** Stable ordered problem codes used to generate the public problem index. */
export const PROBLEM_CODES: readonly ProblemCode[] = [...ProblemCode.options];

/** Public, occurrence-safe definitions keyed by their stable machine code. */
export const PROBLEM_CATALOG: Readonly<Record<ProblemCode, ProblemDefinition>> = Object.fromEntries(
  PROBLEM_CODES.map((code) => [
    code,
    {
      code,
      status: PROBLEM_STATUS[code],
      title: PUBLIC_PROBLEM_TITLES[code],
      summary: PUBLIC_PROBLEM_SUMMARIES[code],
      recovery: PROBLEM_RECOVERY[code],
    },
  ]),
) as Record<ProblemCode, ProblemDefinition>;

/** Resolve a route parameter to a public problem definition without throwing. */
export function problemDefinition(code: string): ProblemDefinition | undefined {
  const parsed = ProblemCode.safeParse(code);
  return parsed.success ? PROBLEM_CATALOG[parsed.data] : undefined;
}

/**
 * The closed set of per-field validation reasons clients may branch on.
 *
 * @remarks
 * This is the field-level analogue of {@link ProblemCode}: a stable machine code that a UI
 * switches on to choose its OWN copy. It exists so callers never have to read
 * {@link FieldIssue.message}, which is a developer diagnostic and not interface text.
 */
export const FieldIssueCode = z
  .enum([
    'invalid_type',
    'invalid_option',
    'invalid_format',
    'too_small',
    'too_big',
    'invalid_value',
  ])
  .describe(
    [
      'Why a single field failed validation. Branch on this to select application-owned copy.',
      '',
      '- `invalid_type`: absent, or present with the wrong type; the wanted type is in `expected`. Note the validator reports a missing field and a wrong-typed field identically, so this code covers both.',
      '- `invalid_option`: not one of a closed set; the legal values are in `options`.',
      '- `invalid_format`: failed a string format (email, uri, date-time, regex); see `format`.',
      '- `too_small` / `too_big`: outside an allowed bound; see `minimum` / `maximum`.',
      '- `invalid_value`: failed a constraint with no more specific code.',
    ].join('\n'),
  );
/** Why a single field failed validation. */
export type FieldIssueCode = z.infer<typeof FieldIssueCode>;

/**
 * One validation failure on one field: a stable code plus the parameters that caused it.
 *
 * @remarks
 * Deliberately carries NO prose. A schema author can put anything in a validator message —
 * config keys, provider payloads, operator instructions — so no thrown string crosses this
 * boundary, and neither does the rejected `input`, which may itself be a secret. Everything a
 * caller needs is machine-readable: branch on `code` and read the parameters to compose your own
 * copy ("must be at least 8 characters" from `too_small` + `minimum: 8`). That is strictly more
 * information than a scrubbed message, with strictly less exposure.
 *
 * @see {@link FieldIssueCode} for the branchable codes.
 */
export const FieldIssue = z.object({
  code: FieldIssueCode,
  expected: z.string().optional().describe('The expected type, on `invalid_type`.'),
  options: z.array(z.string()).optional().describe('The legal values, on `invalid_option`.'),
  format: z
    .string()
    .optional()
    .describe('The string format that failed, on `invalid_format` (e.g. `email`, `date-time`).'),
  minimum: z
    .number()
    .optional()
    .describe('The lower bound, on `too_small` (length for strings/arrays, value for numbers).'),
  maximum: z
    .number()
    .optional()
    .describe('The upper bound, on `too_big` (length for strings/arrays, value for numbers).'),
  inclusive: z
    .boolean()
    .optional()
    .describe('Whether the bound in `minimum`/`maximum` is itself allowed.'),
});
/** One validation failure on one field. */
export type FieldIssue = z.infer<typeof FieldIssue>;

/** An RFC 9457 problem-details object. */
export const Problem = z.object({
  requestedVersion: z.string().optional().describe('The rejected Docket-Version assertion.'),
  supportedVersions: z
    .array(z.string())
    .optional()
    .describe('The API contracts this deployment accepts.'),
  type: z
    .string()
    .describe(
      'A URI reference identifying the problem type. Docket currently uses the RFC standard `about:blank`; the closed `code` field carries the machine-readable classification.',
    ),
  title: z
    .string()
    .describe(
      'A short application-owned summary derived from `code`; never a thrown diagnostic message.',
    ),
  status: z.number().int().describe('The HTTP status code, duplicated here per RFC 9457.'),
  detail: z
    .string()
    .optional()
    .describe('A human-readable explanation specific to this occurrence, when available.'),
  code: ProblemCode.describe('The closed machine-readable code clients branch on.'),
  requiredScope: z
    .string()
    .optional()
    .describe('The OAuth capability scope required when `code` is `insufficient_scope`.'),
  fieldErrors: z
    .record(z.string(), z.array(FieldIssue))
    .optional()
    .describe(
      'Present on `validation_error` (422): a map of field path → the issues on that field; the path `_` holds form-level (non-field) errors. Branch on each issue `code`, never on its `message`.',
    ),
});
/** A problem-details value. */
export type Problem = z.infer<typeof Problem>;
