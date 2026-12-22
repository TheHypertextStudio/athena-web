import { actor, db, genId, invitation, organization, role } from '@docket/db';
import { OrganizationId } from '@docket/identity-access/ids';
import type {
  InvitationCreatedOut,
  InvitationIntroductionOut,
  InvitationOut,
  InvitationPreviewOut,
  MemberInvite,
  MemberOut,
} from '@docket/identity-access/member-contract';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { getContainer } from '../container';
import type { AppEnv } from '../context';
import { env } from '../env';
import { ConflictError, NotFoundError } from '../error';

/** ActorRow is the selected database row shape consumed by these API route serializers. */
export type ActorRow = typeof actor.$inferSelect;
/** InvitationRow is the selected database row shape consumed by these API route serializers. */
export type InvitationRow = typeof invitation.$inferSelect;

/** Days an invitation stays valid before expiring. */
export const INVITATION_TTL_DAYS = 7;

/**
 * toMemberOut converts internal API route data into the public API response shape.
 *
 * @param a - The member's actor row.
 * @param handle - Their verified username, when the caller looked it up (lists do).
 */
export function toMemberOut(a: ActorRow, handle?: string | null): z.input<typeof MemberOut> {
  return {
    ...(handle === undefined ? {} : { handle }),
    actorId: a.id,
    organizationId: a.organizationId,
    displayName: a.displayName,
    avatar: a.avatar,
    status: a.status,
    roleId: a.roleId,
    userId: a.userId,
    createdAt: a.createdAt.toISOString(),
  };
}

/** toInvitationOut converts internal API route data into the public API response shape. */
export function toInvitationOut(i: InvitationRow): z.input<typeof InvitationOut> {
  return {
    id: i.id,
    organizationId: i.organizationId,
    email: i.email,
    roleId: i.roleId,
    asGuest: i.asGuest,
    status: i.status,
    invitedBy: i.invitedBy,
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
    acceptedAt: i.acceptedAt?.toISOString() ?? null,
  };
}

/** Build the invitee-facing acceptance URL for an invitation token. */
export function invitationAcceptUrl(token: string): string {
  const base = env.WEB_URL.replace(/\/+$/, '');
  return `${base}/invitations/${encodeURIComponent(token)}`;
}

/** toInvitationCreatedOut adds the acceptance URL once at creation time. */
export function toInvitationCreatedOut(i: InvitationRow): z.input<typeof InvitationCreatedOut> {
  return {
    ...toInvitationOut(i),
    inviteUrl: invitationAcceptUrl(i.token),
  };
}

/** actorIdParam is the reusable OpenAPI parameter schema for this API route route. */
export const actorIdParam = z.object({ actorId: z.string() });
/** invitationIdParam is the reusable OpenAPI parameter schema for this API route route. */
export const invitationIdParam = z.object({ id: z.string() });
/** tokenParam is the reusable OpenAPI parameter schema for this API route route. */
export const tokenParam = z.object({ token: z.string().min(1) });
/** orgInvitationAcceptParam validates the workspace-scoped invitation accept path params. */
export const orgInvitationAcceptParam = z.object({
  orgId: OrganizationId,
  token: z.string().min(1),
});

async function acceptInvitationRow(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  inv: InvitationRow,
  session: NonNullable<AppEnv['Variables']['session']>,
): Promise<ActorRow> {
  if (inv.status !== 'pending') throw new ConflictError('Invitation is no longer pending');
  if (inv.expiresAt.getTime() < Date.now()) throw new ConflictError('Invitation has expired');

  const existing = await tx
    .select({ id: actor.id })
    .from(actor)
    .where(and(eq(actor.organizationId, inv.organizationId), eq(actor.userId, session.user.id)))
    .limit(1);
  if (existing[0]) throw new ConflictError('Already a member of this organization');

  const [created] = inv.personActorId
    ? await tx
        .update(actor)
        .set({ userId: session.user.id, roleId: inv.roleId })
        .where(
          and(
            eq(actor.id, inv.personActorId),
            eq(actor.organizationId, inv.organizationId),
            eq(actor.kind, 'human'),
            eq(actor.status, 'active'),
            isNull(actor.archivedAt),
            isNull(actor.userId),
          ),
        )
        .returning()
    : await tx
        .insert(actor)
        .values({
          organizationId: inv.organizationId,
          kind: 'human',
          displayName: session.user.name || session.user.email,
          userId: session.user.id,
          roleId: inv.roleId,
        })
        .returning();
  if (!created) {
    throw new ConflictError(
      inv.personActorId
        ? 'The invited person is no longer available for account attachment'
        : 'member actor insert returned no row',
    );
  }

  await tx
    .update(invitation)
    .set({ status: 'accepted', acceptedAt: new Date() })
    .where(eq(invitation.id, inv.id));

  return created;
}

/** One invitation with the workspace and person it names. */
async function readInvitation(token: string) {
  const rows = await db
    .select({
      inv: invitation,
      org: organization,
      roleName: role.name,
      inviter: { displayName: actor.displayName, avatar: actor.avatar },
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(role, eq(role.id, invitation.roleId))
    .leftJoin(actor, eq(actor.id, invitation.invitedBy))
    .where(eq(invitation.token, token))
    .limit(1);
  const hit = rows[0];
  if (!hit) throw new NotFoundError('Invitation not found');
  return hit;
}

/** Shape the part of an invitation anyone holding its link may see. */
function toInvitationIntroduction({
  inv,
  org,
  inviter,
}: Awaited<ReturnType<typeof readInvitation>>): z.input<typeof InvitationIntroductionOut> {
  return {
    organizationId: inv.organizationId,
    organizationName: org.name,
    organizationAvatar: org.avatar,
    invitedBy: inviter,
    status:
      inv.status === 'pending' && inv.expiresAt.getTime() < Date.now() ? 'expired' : inv.status,
  };
}

/**
 * Resolve an invitation token into what a signed-out visitor sees.
 *
 * @remarks
 * Links get forwarded, so this leaves out the invited address, the role and the other members.
 *
 * @throws {NotFoundError} when no invitation matches the token.
 */
export async function getInvitationIntroduction(
  token: string,
): Promise<z.input<typeof InvitationIntroductionOut>> {
  return toInvitationIntroduction(await readInvitation(token));
}

/** How many members an invitation shows by face. */
const INVITATION_PEOPLE_SHOWN = 5;

/**
 * Resolve an invitation token into the preview a signed-in invitee decides from.
 *
 * @throws {NotFoundError} when no invitation matches the token.
 */
export async function getInvitationPreview(
  token: string,
): Promise<z.input<typeof InvitationPreviewOut>> {
  const hit = await readInvitation(token);
  const { inv, org, roleName } = hit;
  const members = and(
    eq(actor.organizationId, inv.organizationId),
    eq(actor.kind, 'human'),
    eq(actor.status, 'active'),
    isNotNull(actor.userId),
    isNull(actor.archivedAt),
  );
  const [people, peopleCount] = await Promise.all([
    db
      .select({ displayName: actor.displayName, avatar: actor.avatar })
      .from(actor)
      .where(members)
      .orderBy(asc(actor.createdAt), asc(actor.id))
      .limit(INVITATION_PEOPLE_SHOWN),
    db.$count(actor, members),
  ]);
  return {
    ...toInvitationIntroduction(hit),
    id: inv.id,
    organizationPurpose: org.purpose,
    people,
    peopleCount,
    email: inv.email,
    roleId: inv.roleId,
    roleName,
    asGuest: inv.asGuest,
    expiresAt: inv.expiresAt.toISOString(),
  };
}

/**
 * Materialize the accepting User's human Actor from a pending invitation token (org-scoped).
 */
export async function acceptInvitation(
  orgId: string,
  token: string,
  session: NonNullable<AppEnv['Variables']['session']>,
): Promise<ActorRow> {
  return db.transaction(async (tx) => {
    const invRows = await tx
      .select()
      .from(invitation)
      .where(and(eq(invitation.token, token), eq(invitation.organizationId, orgId)))
      .limit(1)
      .for('update');
    const inv = invRows[0];
    if (!inv) throw new NotFoundError('Invitation not found');
    return acceptInvitationRow(tx, inv, session);
  });
}

/**
 * Materialize the accepting User's human Actor from a pending invitation token (global token).
 */
export async function acceptInvitationByToken(
  token: string,
  session: NonNullable<AppEnv['Variables']['session']>,
): Promise<ActorRow> {
  return db.transaction(async (tx) => {
    const invRows = await tx
      .select()
      .from(invitation)
      .where(eq(invitation.token, token))
      .limit(1)
      .for('update');
    const inv = invRows[0];
    if (!inv) throw new NotFoundError('Invitation not found');
    return acceptInvitationRow(tx, inv, session);
  });
}

/**
 * Create a pending invitation row for `email`/`roleId` in the active org.
 *
 * @remarks
 * Shared by `POST /invite` and `POST /invitations`. Refuses personal orgs and
 * validates the role belongs to the org. The `organization_id`/`invited_by` come
 * from the verified actor context, never the body.
 *
 * @param orgId - The active organization id (from the verified actor context).
 * @param actorId - The inviting actor's id (recorded as `invited_by`).
 * @param body - The validated invite body (`email`, `roleId`, optional `asGuest`).
 * @returns the inserted invitation row.
 * @throws {NotFoundError} when the org or the target role does not exist.
 * @throws {ConflictError} when inviting into a personal organization.
 */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Create a workspace invitation, optionally bound to a person record that has no account yet.
 *
 * @param orgId - The workspace the invitation admits someone to.
 * @param actorId - The member sending the invitation.
 * @param body - The invited address, the role, and the optional person to attach the account to.
 * @returns The stored invitation.
 * @throws NotFoundError when the workspace, role, or accountless person does not exist.
 * @throws ConflictError when the workspace is personal and cannot take members.
 */
export async function createInvitation(
  orgId: string,
  actorId: string,
  body: z.infer<typeof MemberInvite>,
): Promise<InvitationRow> {
  const orgRows = await db.select().from(organization).where(eq(organization.id, orgId)).limit(1);
  const org = orgRows[0];
  if (!org) throw new NotFoundError('Organization not found');
  if (org.isPersonal) throw new ConflictError('Cannot invite members into a personal organization');

  const roleRows = await db
    .select()
    .from(role)
    .where(and(eq(role.id, body.roleId), eq(role.organizationId, orgId)))
    .limit(1);
  const targetRole = roleRows[0];
  if (!targetRole) throw new NotFoundError('Role not found');

  if (body.personActorId) {
    const [person] = await db
      .select({ id: actor.id })
      .from(actor)
      .where(
        and(
          eq(actor.id, body.personActorId),
          eq(actor.organizationId, orgId),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
          isNull(actor.archivedAt),
          isNull(actor.userId),
        ),
      )
      .limit(1);
    if (!person) throw new NotFoundError('Accountless person not found');
  }

  const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);
  const inserted = await db
    .insert(invitation)
    .values({
      organizationId: orgId,
      email: body.email,
      personActorId: body.personActorId ?? null,
      roleId: body.roleId,
      asGuest: body.asGuest ?? false,
      token: genId(),
      invitedBy: actorId,
      expiresAt,
    })
    .returning();
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!row) throw new Error('invitation insert returned no row');

  const acceptUrl = invitationAcceptUrl(row.token);
  const guestSuffix = row.asGuest ? ' as a guest' : '';
  const text = [
    `You have been invited to join ${org.name} on Docket${guestSuffix} with the ${targetRole.name} role.`,
    '',
    `Accept the invitation: ${acceptUrl}`,
    '',
    `This invitation expires in ${INVITATION_TTL_DAYS} days.`,
  ].join('\n');
  const html = [
    `<p>You have been invited to join <strong>${escapeHtml(org.name)}</strong> on Docket${guestSuffix} with the <strong>${escapeHtml(targetRole.name)}</strong> role.</p>`,
    `<p><a href="${escapeHtml(acceptUrl)}">Accept invitation</a></p>`,
    `<p>If the link does not open directly, copy and paste this URL into your browser: ${escapeHtml(acceptUrl)}</p>`,
    `<p>This invitation expires in ${INVITATION_TTL_DAYS} days.</p>`,
  ].join('\n');

  try {
    await getContainer().mailer.send({
      to: row.email,
      subject: `You are invited to join ${org.name} on Docket`,
      text,
      html,
    });
  } catch (error) {
    // Mail delivery failures must not discard a persisted invitation because the caller also receives the copyable link.
    console.error('Failed to dispatch workspace invitation email:', error);
  }

  return row;
}

/** Accountless people cannot preserve another member's access to the workspace. */
export function isAccountBackedOwner(target: ActorRow, ownerRoleId: string | null): boolean {
  return target.userId !== null && ownerRoleId !== null && target.roleId === ownerRoleId;
}
