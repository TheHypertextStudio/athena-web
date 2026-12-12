/** `@docket/api` — authenticated passkey management mounted at `/v1/me/passkeys`. */
import { LAST_PASSKEY_MESSAGE, canRemovePasskey, identifyPasskeyProvider } from '@docket/auth';
import { db, passkey, user as userTable } from '@docket/db';
import {
  PasskeyDeleteOut,
  PasskeyRenameIn,
  PasskeySummary,
} from '@docket/identity-access/passkey-management-contract';
import { and, asc, eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv, AuthSession } from '../context';
import { CursorQuery, pageOf } from '../contracts/pagination';
import { AuthError, CapabilityError, NotFoundError } from '../error';
import { pageResultById, seekAfterId } from '../lib/list-cursor';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';

/** Require the signed-in person whose credentials are being managed. */
function requireSession(c: Context<AppEnv>): NonNullable<AuthSession> {
  const current = c.get('session');
  if (!current?.user.id) throw new AuthError('Authentication required.');
  return current;
}

const passkeyParam = z.object({ id: z.string().min(1) });

/** The columns a management screen may see; the public key and counter never leave the row. */
const summaryColumns = {
  id: passkey.id,
  name: passkey.name,
  deviceType: passkey.deviceType,
  backedUp: passkey.backedUp,
  transports: passkey.transports,
  aaguid: passkey.aaguid,
  createdAt: passkey.createdAt,
  lastUsedAt: passkey.lastUsedAt,
};
type PasskeyRow = Pick<typeof passkey.$inferSelect, keyof typeof summaryColumns>;

/** One passkey scoped to its owner, so no route can reach another person's credential. */
function ownedBy(id: string, userId: string): ReturnType<typeof and> {
  return and(eq(passkey.id, id), eq(passkey.userId, userId));
}

/** Convert a credential into the deliberately assertion-free management DTO. */
function toSummary(row: PasskeyRow): z.input<typeof PasskeySummary> {
  return {
    id: row.id,
    name: row.name ?? null,
    deviceType: row.deviceType,
    backedUp: row.backedUp,
    transports: row.transports?.split(',').filter(Boolean) ?? [],
    aaguid: row.aaguid ?? null,
    provider: identifyPasskeyProvider({
      aaguid: row.aaguid,
      storedName: row.name,
      deviceType: row.deviceType,
      backedUp: row.backedUp,
      transports: row.transports,
    }),
    createdAt: row.createdAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

const mePasskeys = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Me',
      summary: 'List passkeys',
      response: pageOf(PasskeySummary),
      description:
        "List safe summaries of the signed-in user's passkeys. Credential ids, public keys, and counters are never returned.",
    }),
    zQuery(CursorQuery),
    async (c) => {
      const { user } = requireSession(c);
      const { cursor, limit } = c.req.valid('query');
      const rows = await db
        .select(summaryColumns)
        .from(passkey)
        .where(and(eq(passkey.userId, user.id), seekAfterId(passkey.id, cursor, 'asc')))
        .orderBy(asc(passkey.id))
        .limit(limit + 1);
      return ok(c, pageOf(PasskeySummary), pageResultById(rows.map(toSummary), limit));
    },
  )
  .patch(
    '/:id',
    apiDoc({
      tag: 'Me',
      summary: 'Rename a passkey',
      response: PasskeySummary,
      description: 'Rename exactly one passkey owned by the signed-in user.',
    }),
    zParam(passkeyParam),
    zJson(PasskeyRenameIn),
    async (c) => {
      const { user } = requireSession(c);
      const { id } = c.req.valid('param');
      const { name } = c.req.valid('json');
      const [updated] = await db
        .update(passkey)
        .set({ name })
        .where(ownedBy(id, user.id))
        .returning(summaryColumns);
      if (!updated) throw new NotFoundError('Passkey not found.');
      return ok(c, PasskeySummary, toSummary(updated));
    },
  )
  .delete(
    '/:id',
    apiDoc({
      tag: 'Me',
      summary: 'Delete a passkey',
      response: PasskeyDeleteOut,
      description:
        'Delete one owned passkey while preserving account reachability. The credential id is returned only after deletion so a native credential provider can invalidate its stale entry.',
    }),
    zParam(passkeyParam),
    async (c) => {
      const { user } = requireSession(c);
      const { id } = c.req.valid('param');
      const credentialId = await db.transaction(async (tx) => {
        // Lock the owner, not an individual passkey: competing deletions may target different rows.
        await tx
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.id, user.id))
          .for('update');
        const [owned] = await tx
          .select({ credentialID: passkey.credentialID })
          .from(passkey)
          .where(ownedBy(id, user.id))
          .limit(1);
        if (!owned) throw new NotFoundError('Passkey not found.');
        if (!(await canRemovePasskey(user.id, tx))) throw new CapabilityError(LAST_PASSKEY_MESSAGE);
        await tx.delete(passkey).where(ownedBy(id, user.id));
        return owned.credentialID;
      });
      return ok(c, PasskeyDeleteOut, { status: true, credentialId });
    },
  );

export default mePasskeys;
