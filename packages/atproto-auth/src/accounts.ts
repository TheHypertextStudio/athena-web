/**
 * `@docket/atproto-auth` — the DID as the account's own identity.
 *
 * @remarks
 * An ATProto DID is not one more linked login. It is stored on the user row (`user.did`, declared
 * by the plugin's schema), unique across accounts and set once. Sign-in finds the account by it,
 * and a move to another server keeps working because the DID does not change. Handles live on the
 * person's server and are looked up, never stored here.
 */
import type { GenericEndpointContext } from 'better-auth';

/** The user field that holds the account's DID. */
export const DID_FIELD = 'did';

/** The user columns the plugin reads. */
export interface DidUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly did?: string | null;
}

/** How {@link adoptDid} ended. */
export type AdoptResult =
  /** The account had no DID and now has this one. */
  | 'adopted'
  /** The account already had this DID. */
  | 'unchanged'
  /** Another account has this DID. */
  | 'taken'
  /** The account already has a different DID, which is never replaced. */
  | 'different';

/**
 * Find the account whose identity is a DID.
 *
 * @param ctx - The endpoint context.
 * @param did - The verified DID.
 * @returns The user, or `null` when no account has it.
 */
export async function findUserByDid(
  ctx: GenericEndpointContext,
  did: string,
): Promise<DidUser | null> {
  return ctx.context.adapter.findOne<DidUser>({
    model: 'user',
    where: [{ field: DID_FIELD, value: did }],
  });
}

/**
 * Make a DID the identity of an account that has none.
 *
 * @remarks
 * A DID is set once. Replacing it would change who the account is, and every record a later phase
 * writes under the old DID would stop belonging to it, so a different DID is refused rather than
 * swapped. The unique index on `user.did` settles a race between two accounts adopting one DID.
 *
 * @param ctx - The endpoint context.
 * @param user - The signed-in account.
 * @param did - The verified DID.
 * @returns What happened.
 */
export async function adoptDid(
  ctx: GenericEndpointContext,
  user: DidUser,
  did: string,
): Promise<AdoptResult> {
  if (user.did === did) return 'unchanged';
  if (user.did) return 'different';
  const holder = await findUserByDid(ctx, did);
  if (holder) return holder.id === user.id ? 'unchanged' : 'taken';
  await ctx.context.internalAdapter.updateUser(user.id, { [DID_FIELD]: did });
  return 'adopted';
}

/** The reserved domain of the address an account carries until it has a real email. */
export const NO_EMAIL_DOMAIN = 'atproto.invalid';

/**
 * The placeholder address of an account created without an email.
 *
 * @remarks
 * Better Auth needs every account to have a unique address. RFC 2606 reserves `.invalid`, so this
 * one can never be delivered; mail transports skip it. The local part is a hash of the DID, so it
 * is unique per DID without putting the DID in an address.
 *
 * @param did - The account's DID.
 * @returns An address under {@link NO_EMAIL_DOMAIN}.
 */
export async function noEmailAddress(did: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(did));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0'));
  return `${hex.join('').slice(0, 32)}@${NO_EMAIL_DOMAIN}`;
}

/**
 * Whether an address is the placeholder of an account without an email.
 *
 * @param email - The account's address.
 * @returns True for addresses under {@link NO_EMAIL_DOMAIN}.
 */
export function hasNoEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`);
}
