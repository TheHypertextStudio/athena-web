/**
 * `@docket/db` — Identity, team membership, RBAC grants, org/account lifecycle,
 * billing entitlements, staff access, invitations, and audit-feed enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * The three kinds of Actor: human, agent, or team.
 *
 * @remarks
 * All three are assignable. A `team` actor is 1:1 with a {@link import('../schema/identity').team}
 * row via `actor.team_id`, which is what lets a work object name a team as its assignee, lead, or
 * owner without any work table growing a second FK. Assigning a task to a team actor routes it to
 * that team's Triage rather than to a person.
 */
export const actorKind = pgEnum('actor_kind', ['human', 'agent', 'team']);

/** Whether an Actor is active or suspended. */
export const actorStatus = pgEnum('actor_status', ['active', 'suspended']);

/**
 * A person's standing on one team, independent of their org-wide role.
 *
 * @remarks
 * Org role (`actor.role_id`) says what someone may do in the workspace; this says what they are on
 * *this* team. The two are orthogonal — an org admin can be a plain member of a working group, and
 * a `guest` here is a team-scoped guest, not necessarily an org guest.
 */
export const teamMemberRole = pgEnum('team_member_role', ['manager', 'member', 'guest']);

/** The five capabilities, in ascending rank. */
export const grantCapability = pgEnum('grant_capability', [
  'view',
  'comment',
  'contribute',
  'assign',
  'manage',
]);

/** Whether a grant's subject is an Actor or a Role. */
export const grantSubjectKind = pgEnum('grant_subject_kind', ['actor', 'role']);

/** Containment node kinds a grant/resource can target. */
export const resourceKind = pgEnum('resource_kind', [
  'organization',
  'team',
  'initiative',
  'program',
  'project',
  'cycle',
  'task',
]);

/** Resource visibility: public to org members, or private (grant-only). */
export const visibility = pgEnum('visibility', ['public', 'private']);

/** Grant effect — deny is deferred behind a compile-dead flag, but the enum exists. */
export const grantEffect = pgEnum('grant_effect', ['allow', 'deny']);

/** Organization data-lifecycle state machine (trial → export → deletion). */
export const orgLifecycleState = pgEnum('org_lifecycle_state', [
  'trialing',
  'active',
  'past_due',
  'export_window',
  'pending_deletion',
  'deleted',
]);

/** Lifecycle of one paid organization-product entitlement. */
export const productEntitlementStatus = pgEnum('product_entitlement_status', [
  'trialing',
  'active',
  'past_due',
  'canceled',
]);

/** Whether an organization product was purchased or granted by an operator. */
export const productEntitlementSource = pgEnum('product_entitlement_source', [
  'stripe',
  'complimentary',
]);

/** Service-operator staff tiers. */
export const staffRole = pgEnum('staff_role', ['support', 'finance', 'superadmin']);

/**
 * What provisions and may withdraw a staff grant.
 *
 * @remarks
 * `manual` rows are granted through the admin console and are never touched by the Google
 * Workspace group sync — that is what keeps a break-glass operator reachable when the
 * directory lookup or the Workspace configuration itself is broken. `google_group` rows are
 * owned by the sync: it promotes, demotes, and revokes them to match group membership.
 */
export const staffManagedBy = pgEnum('staff_managed_by', ['manual', 'google_group']);

/**
 * User account end-of-life state (the account-level mirror of {@link orgLifecycleState}).
 *
 * @remarks
 * Lives on the app-owned `hub` row (1:1 with a User), never the Better-Auth-managed
 * `user` table. `pending_deletion` is a recoverable grace state: the user can sign back
 * in and cancel until `hub.delete_after_at` elapses, at which point the account-deletion
 * cron sweep hard-deletes the user. There is no `deleted` member because the row is gone
 * once the purge completes — `active`/`pending_deletion` are the only observable states.
 */
export const accountDeletionState = pgEnum('account_deletion_state', [
  'active',
  'pending_deletion',
]);

/**
 * Status of one asynchronous personal-data export job (the `account_export` queue).
 *
 * @remarks
 * A request inserts a `pending` row; the export cron sweep generates the archive to blob
 * storage and advances it to `ready` (or `failed`). A `ready` artifact past its
 * `expires_at` is swept to `expired` so its download link is no longer offered.
 */
export const accountExportStatus = pgEnum('account_export_status', [
  'pending',
  'ready',
  'failed',
  'expired',
]);

/** Invitation status (frozen addition). */
export const invitationStatus = pgEnum('invitation_status', [
  'pending',
  'accepted',
  'revoked',
  'expired',
]);

/** Audit-feed subject kinds; `agent` is a first-class subject (frozen). */
export const auditSubjectType = pgEnum('audit_subject_type', [
  'organization',
  'team',
  'initiative',
  'program',
  'project',
  'cycle',
  'task',
  'actor',
  'agent',
  'agent_session',
  'comment',
  'update',
  'integration',
  'role',
  'grant',
  'membership',
]);

/** Audit-feed event kinds. */
export const auditEventType = pgEnum('audit_event_type', [
  'created',
  'updated',
  'state_changed',
  'assigned',
  'commented',
  'archived',
  'deleted',
  'moved',
  'linked',
  'member_added',
  'member_removed',
  'role_changed',
  'grant_changed',
  'approved',
  'rejected',
]);
