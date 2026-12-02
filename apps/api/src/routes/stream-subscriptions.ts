/**
 * `@docket/api` — per-user stream subscription router (mounted at `/v1/orgs/:orgId/stream/subscriptions`).
 *
 * @remarks
 * Stores a user's explicit follow or mute preference for a canonical entity identity
 * `(entityKind, source, externalId)` and filters muted targets out of workspace stream reads.
 */
import { CanonicalEntityKind, SourceSystemKind } from '@docket/connections/event-contract';
import { db, type event, streamSubscription } from '@docket/db';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';

/** Input schema for creating or updating a user's stream subscription. */
export const StreamSubscriptionUpsert = z
  .object({
    entityKind: CanonicalEntityKind.describe('Canonical entity kind of the subscription target.'),
    source: SourceSystemKind.describe('Source system that owns the subscription target.'),
    externalId: z.string().min(1).describe('Native identifier of the target within its source.'),
    muted: z
      .boolean()
      .default(false)
      .describe('Whether matching events are hidden from the caller stream.'),
  })
  .meta({
    id: 'StreamSubscriptionUpsert',
    description: 'Create or update a stream subscription.',
  });
/** Validated stream-subscription upsert body. */
export type StreamSubscriptionUpsert = z.infer<typeof StreamSubscriptionUpsert>;

/** Public representation of one stream subscription row. */
export const StreamSubscriptionOut = z
  .object({
    id: z.string().describe('Stream subscription identifier.'),
    userId: z.string().describe('User identifier that owns the subscription.'),
    entityKind: CanonicalEntityKind.describe('Canonical entity kind of the target.'),
    source: SourceSystemKind.describe('Source system that owns the target.'),
    externalId: z.string().describe('Native identifier of the target within its source.'),
    muted: z.boolean().describe('Whether matching events are muted for this user.'),
  })
  .meta({
    id: 'StreamSubscriptionOut',
    description: 'A user stream subscription for following or muting a canonical entity.',
  });
/** Stream-subscription representation value. */
export type StreamSubscriptionOut = z.infer<typeof StreamSubscriptionOut>;

/** List response wrapper for a user's stream subscriptions. */
export const StreamSubscriptionListOut = z
  .object({
    items: z.array(StreamSubscriptionOut).describe('Stream subscriptions owned by the caller.'),
  })
  .meta({
    id: 'StreamSubscriptionListOut',
    description: 'List of caller stream subscriptions.',
  });
/** Stream-subscription list value. */
export type StreamSubscriptionListOut = z.infer<typeof StreamSubscriptionListOut>;

/** Delete response wrapper for removing a stream subscription. */
export const StreamSubscriptionDeleteOut = z
  .object({
    id: z.string().describe('Identifier of the deleted stream subscription.'),
  })
  .meta({
    id: 'StreamSubscriptionDeleteOut',
    description: 'Deleted stream subscription identifier.',
  });
/** Stream-subscription deletion result value. */
export type StreamSubscriptionDeleteOut = z.infer<typeof StreamSubscriptionDeleteOut>;

const subscriptionIdParam = z.object({
  subscriptionId: z.string().describe('Identifier of the stream subscription to remove.'),
});

function subscriptionKey(entityKind: string, source: string, externalId: string): string {
  return `${entityKind}\u0000${source}\u0000${externalId}`;
}

function isRowMuted(row: typeof event.$inferSelect, mutedKeys: ReadonlySet<string>): boolean {
  const entityKind = row.entityKind ?? row.entity?.kind;
  const externalId = row.entity?.externalId ?? row.externalId;
  if (!entityKind || !externalId) return false;
  if (mutedKeys.has(subscriptionKey(entityKind, row.sourceSystem, externalId))) return true;
  return row.entity
    ? mutedKeys.has(subscriptionKey(entityKind, row.entity.source, externalId))
    : false;
}

/**
 * Filter out stream event rows whose canonical entity is muted by the caller.
 *
 * @param userId - Authenticated user id, or null when no user session is attached.
 * @param rows - Candidate event rows already checked for workspace visibility.
 * @returns Rows whose entity target does not match any muted subscription for `userId`.
 */
export async function filterMutedStreamRows(
  userId: string | null,
  rows: (typeof event.$inferSelect)[],
): Promise<(typeof event.$inferSelect)[]> {
  if (!userId || rows.length === 0) return rows;
  const mutedRows = await db
    .select({
      entityKind: streamSubscription.entityKind,
      source: streamSubscription.source,
      externalId: streamSubscription.externalId,
    })
    .from(streamSubscription)
    .where(and(eq(streamSubscription.userId, userId), eq(streamSubscription.muted, true)));
  if (mutedRows.length === 0) return rows;

  const mutedKeys = new Set(
    mutedRows.map((row) => subscriptionKey(row.entityKind, row.source, row.externalId)),
  );
  return rows.filter((row) => !isRowMuted(row, mutedKeys));
}

/** Stream subscription router: list, upsert, and delete explicit follow or mute entries. */
const streamSubscriptions = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Stream',
      summary: 'List stream subscriptions',
      response: StreamSubscriptionListOut,
      description:
        'List every follow or mute subscription owned by the authenticated caller across canonical entities.',
    }),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const items = await db
        .select({
          id: streamSubscription.id,
          userId: streamSubscription.userId,
          entityKind: streamSubscription.entityKind,
          source: streamSubscription.source,
          externalId: streamSubscription.externalId,
          muted: streamSubscription.muted,
        })
        .from(streamSubscription)
        .where(eq(streamSubscription.userId, session.user.id))
        .orderBy(asc(streamSubscription.createdAt), asc(streamSubscription.id));
      return ok(c, StreamSubscriptionListOut, { items });
    },
  )
  .post(
    '/',
    apiDoc({
      tag: 'Stream',
      summary: 'Upsert a stream subscription',
      response: StreamSubscriptionOut,
      description:
        'Create or update an explicit follow or mute subscription for one canonical entity identity.',
    }),
    zJson(StreamSubscriptionUpsert),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { orgId, actorId } = c.get('actorCtx');
      const body = c.req.valid('json');
      const rows = await db
        .insert(streamSubscription)
        .values({
          organizationId: orgId,
          createdBy: actorId,
          userId: session.user.id,
          entityKind: body.entityKind,
          source: body.source,
          externalId: body.externalId,
          muted: body.muted,
        })
        .onConflictDoUpdate({
          target: [
            streamSubscription.userId,
            streamSubscription.entityKind,
            streamSubscription.source,
            streamSubscription.externalId,
          ],
          set: { muted: body.muted, updatedAt: new Date() },
        })
        .returning({
          id: streamSubscription.id,
          userId: streamSubscription.userId,
          entityKind: streamSubscription.entityKind,
          source: streamSubscription.source,
          externalId: streamSubscription.externalId,
          muted: streamSubscription.muted,
        });
      const row = rows[0];
      /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
      if (!row) throw new Error('Stream subscription upsert returned no row');
      return ok(c, StreamSubscriptionOut, row);
    },
  )
  .delete(
    '/:subscriptionId',
    apiDoc({
      tag: 'Stream',
      summary: 'Delete a stream subscription',
      response: StreamSubscriptionDeleteOut,
      description:
        'Remove one stream subscription owned by the authenticated caller, returning 404 when absent.',
    }),
    zParam(subscriptionIdParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { subscriptionId } = c.req.valid('param');
      const deleted = await db
        .delete(streamSubscription)
        .where(
          and(
            eq(streamSubscription.id, subscriptionId),
            eq(streamSubscription.userId, session.user.id),
          ),
        )
        .returning({ id: streamSubscription.id });
      const row = deleted[0];
      if (!row) throw new NotFoundError('Stream subscription not found');
      return ok(c, StreamSubscriptionDeleteOut, { id: row.id });
    },
  );

export default streamSubscriptions;
