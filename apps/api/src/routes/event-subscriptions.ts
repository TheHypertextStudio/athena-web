/**
 * `@docket/api` — integration event subscription router
 * (mounted at `/v1/orgs/:orgId/integrations/:id/event-subscriptions`).
 *
 * @remarks
 * Manages external webhook and push-channel registrations (`event_subscription`) attached to an
 * organization's integration, without exposing internal `ingestToken` routing secrets.
 */
import { EventSubscriptionId, IntegrationId } from '@docket/connections/ids';
import { OrganizationId } from '@docket/identity-access/ids';
import { db, eventSubscription, integration } from '@docket/db';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { created, ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { integrationIdParam } from './integration-route-contracts';

/** Health status of an external event subscription. */
export const EventSubscriptionStatus = z.enum(['active', 'expired', 'revoked', 'error']);
/** Event-subscription status value. */
export type EventSubscriptionStatus = z.infer<typeof EventSubscriptionStatus>;

/** Request body for creating an integration event subscription. */
export const EventSubscriptionCreate = z
  .object({
    provider: z.string().min(1).describe('External provider key owning this subscription.'),
    externalSubscriptionId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe('Provider-issued subscription or watch-channel identifier, when applicable.'),
    status: EventSubscriptionStatus.optional().describe(
      'Initial subscription lifecycle status; defaults to active.',
    ),
    expiresAt: z.iso
      .datetime()
      .nullable()
      .optional()
      .describe('ISO-8601 timestamp when the provider channel expires, or null.'),
    cursor: z
      .string()
      .nullable()
      .optional()
      .describe('Provider delta or sync token associated with this subscription.'),
    metadata: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Provider-specific non-secret registration metadata.'),
  })
  .meta({
    id: 'EventSubscriptionCreate',
    description: 'Create an external event subscription for an integration.',
  });
/** Validated create body for an event subscription. */
export type EventSubscriptionCreate = z.infer<typeof EventSubscriptionCreate>;

/** Request body for updating mutable fields on an integration event subscription. */
export const EventSubscriptionUpdate = z
  .object({
    status: EventSubscriptionStatus.optional().describe('Updated subscription lifecycle status.'),
    expiresAt: z.iso
      .datetime()
      .nullable()
      .optional()
      .describe('Updated ISO-8601 expiration timestamp, or null to clear.'),
    cursor: z
      .string()
      .nullable()
      .optional()
      .describe('Updated provider delta or sync cursor, or null to clear.'),
    metadata: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Replacement provider registration metadata object.'),
  })
  .meta({
    id: 'EventSubscriptionUpdate',
    description: 'Update mutable fields on an integration event subscription.',
  });
/** Validated patch body for an event subscription. */
export type EventSubscriptionUpdate = z.infer<typeof EventSubscriptionUpdate>;

/** Public representation of an integration event subscription. */
export const EventSubscriptionOut = z
  .object({
    id: EventSubscriptionId,
    organizationId: OrganizationId,
    integrationId: IntegrationId,
    provider: z.string().describe('External provider key owning this subscription.'),
    externalSubscriptionId: z
      .string()
      .nullable()
      .describe('Provider-issued subscription or channel identifier, or null.'),
    status: EventSubscriptionStatus.describe('Current subscription lifecycle status.'),
    expiresAt: z
      .string()
      .nullable()
      .describe('ISO-8601 expiration timestamp for renewal, or null when persistent.'),
    cursor: z.string().nullable().describe('Provider sync or delta cursor, or null.'),
    metadata: z
      .record(z.string(), z.unknown())
      .describe('Non-secret provider registration metadata.'),
    createdAt: z.string().describe('ISO-8601 creation timestamp.'),
    updatedAt: z.string().describe('ISO-8601 last-update timestamp.'),
  })
  .meta({
    id: 'EventSubscriptionOut',
    description: 'External webhook or push-channel registration tied to an integration.',
  });
/** Event-subscription representation value. */
export type EventSubscriptionOut = z.infer<typeof EventSubscriptionOut>;

/** List response wrapper for an integration's event subscriptions. */
export const EventSubscriptionListOut = z
  .object({
    items: z
      .array(EventSubscriptionOut)
      .describe('Event subscriptions configured on the integration.'),
  })
  .meta({
    id: 'EventSubscriptionListOut',
    description: 'Event subscriptions registered for an integration.',
  });
/** Event-subscription list value. */
export type EventSubscriptionListOut = z.infer<typeof EventSubscriptionListOut>;

/** Response returned after deleting an event subscription. */
export const EventSubscriptionDeleteOut = z
  .object({
    id: EventSubscriptionId,
  })
  .meta({
    id: 'EventSubscriptionDeleteOut',
    description: 'Identifier of the deleted event subscription.',
  });
/** Event-subscription deletion result value. */
export type EventSubscriptionDeleteOut = z.infer<typeof EventSubscriptionDeleteOut>;

const subscriptionParam = z.object({
  id: z.string().describe('Identifier of the parent integration.'),
  subscriptionId: z.string().describe('Identifier of the event subscription.'),
});

function toOut(row: typeof eventSubscription.$inferSelect): z.input<typeof EventSubscriptionOut> {
  return {
    id: row.id,
    organizationId: row.organizationId,
    integrationId: row.integrationId,
    provider: row.provider,
    externalSubscriptionId: row.externalSubscriptionId,
    status: row.status,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    cursor: row.cursor,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function assertIntegrationInOrg(orgId: string, integrationId: string): Promise<void> {
  const rows = await db
    .select({ id: integration.id })
    .from(integration)
    .where(and(eq(integration.id, integrationId), eq(integration.organizationId, orgId)))
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Integration not found');
}

function subscriptionPatchFields(
  body: EventSubscriptionUpdate,
): Partial<typeof eventSubscription.$inferInsert> {
  return {
    ...(body.status !== undefined ? { status: body.status } : {}),
    ...(body.expiresAt !== undefined
      ? { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null }
      : {}),
    ...(body.cursor !== undefined ? { cursor: body.cursor } : {}),
    ...(body.metadata !== undefined ? { metadata: body.metadata } : {}),
  };
}

/** Event-subscriptions router: list, create, update, and remove integration subscriptions. */
const eventSubscriptions = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Integrations',
      summary: 'List integration event subscriptions',
      response: EventSubscriptionListOut,
      description:
        'List all external webhook or push-channel registrations configured for one integration in the workspace.',
    }),
    zParam(integrationIdParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      await assertIntegrationInOrg(orgId, id);
      const rows = await db
        .select()
        .from(eventSubscription)
        .where(
          and(eq(eventSubscription.integrationId, id), eq(eventSubscription.organizationId, orgId)),
        )
        .orderBy(asc(eventSubscription.createdAt), asc(eventSubscription.id));
      return ok(c, EventSubscriptionListOut, { items: rows.map(toOut) });
    },
  )
  .post(
    '/',
    capabilityGuard('manage'),
    apiDoc({
      status: 201,
      tag: 'Integrations',
      summary: 'Create an integration event subscription',
      capability: 'manage',
      response: EventSubscriptionOut,
      description:
        'Register a new external event subscription for an integration in the workspace.',
    }),
    zParam(integrationIdParam),
    zJson(EventSubscriptionCreate),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      await assertIntegrationInOrg(orgId, id);
      const inserted = await db
        .insert(eventSubscription)
        .values({
          organizationId: orgId,
          createdBy: actorId,
          integrationId: id,
          provider: body.provider,
          externalSubscriptionId: body.externalSubscriptionId ?? null,
          status: body.status ?? 'active',
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          cursor: body.cursor ?? null,
          metadata: body.metadata ?? {},
        })
        .returning();
      const row = inserted[0];
      /* v8 ignore next -- @preserve defensive: insert always returns a row */
      if (!row) throw new Error('Event subscription insert returned no row');
      return created(c, EventSubscriptionOut, toOut(row), null);
    },
  )
  .patch(
    '/:subscriptionId',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Update an integration event subscription',
      capability: 'manage',
      response: EventSubscriptionOut,
      description:
        'Update status, expiration, sync cursor, or metadata on one event subscription belonging to the integration.',
    }),
    zParam(subscriptionParam),
    zJson(EventSubscriptionUpdate),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id, subscriptionId } = c.req.valid('param');
      const body = c.req.valid('json');
      await assertIntegrationInOrg(orgId, id);
      const patch = subscriptionPatchFields(body);
      const where = and(
        eq(eventSubscription.id, subscriptionId),
        eq(eventSubscription.integrationId, id),
        eq(eventSubscription.organizationId, orgId),
      );
      const rows =
        Object.keys(patch).length === 0
          ? await db.select().from(eventSubscription).where(where).limit(1)
          : await db.update(eventSubscription).set(patch).where(where).returning();
      const row = rows[0];
      if (!row) throw new NotFoundError('Event subscription not found');
      return ok(c, EventSubscriptionOut, toOut(row));
    },
  )
  .delete(
    '/:subscriptionId',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Delete an integration event subscription',
      capability: 'manage',
      response: EventSubscriptionDeleteOut,
      description:
        'Delete an event subscription from an integration, returning 404 when the integration or subscription is absent.',
    }),
    zParam(subscriptionParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id, subscriptionId } = c.req.valid('param');
      await assertIntegrationInOrg(orgId, id);
      const deleted = await db
        .delete(eventSubscription)
        .where(
          and(
            eq(eventSubscription.id, subscriptionId),
            eq(eventSubscription.integrationId, id),
            eq(eventSubscription.organizationId, orgId),
          ),
        )
        .returning({ id: eventSubscription.id });
      const row = deleted[0];
      if (!row) throw new NotFoundError('Event subscription not found');
      return ok(c, EventSubscriptionDeleteOut, { id: row.id });
    },
  );

export default eventSubscriptions;
