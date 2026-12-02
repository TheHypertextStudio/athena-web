/**
 * `@docket/api` — service-admin combined approvals queue (mounted at `/admin/approvals`).
 */
import {
  agentSession,
  billingDiscountApplication,
  db,
  notificationIntent,
  organization,
} from '@docket/db';
import { desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';

import { AdminApprovalsOut } from '../admin-wave3-dto';
import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';

const QUEUE_LIMIT = 50;

/** Sub-router returning pending notification intents, discount applications, and stuck sessions. */
export const adminApprovalsRoutes = new Hono<AppEnv>().get(
  '/',
  apiDoc({
    tag: 'Admin',
    summary: 'List pending operator approvals and awaiting-approval sessions',
    response: AdminApprovalsOut,
    description:
      'Returns bounded queues of draft/scheduled notification announcements, discount applications awaiting finance review, and agent sessions parked in awaiting_approval.',
  }),
  async (c) => {
    const [pendingNotifications, pendingDiscounts, stuckSessions] = await Promise.all([
      db
        .select({
          id: notificationIntent.id,
          subject: notificationIntent.subject,
          status: notificationIntent.status,
          priority: notificationIntent.priority,
          createdAt: notificationIntent.createdAt,
        })
        .from(notificationIntent)
        .where(inArray(notificationIntent.status, ['draft', 'scheduled']))
        .orderBy(desc(notificationIntent.createdAt))
        .limit(QUEUE_LIMIT),
      db
        .select({
          id: billingDiscountApplication.id,
          organizationId: billingDiscountApplication.organizationId,
          organizationName: organization.name,
          programKey: billingDiscountApplication.programKey,
          status: billingDiscountApplication.status,
          createdAt: billingDiscountApplication.createdAt,
        })
        .from(billingDiscountApplication)
        .innerJoin(organization, eq(billingDiscountApplication.organizationId, organization.id))
        .where(inArray(billingDiscountApplication.status, ['submitted', 'needs_information']))
        .orderBy(desc(billingDiscountApplication.createdAt))
        .limit(QUEUE_LIMIT),
      db
        .select({
          id: agentSession.id,
          organizationId: agentSession.organizationId,
          organizationName: organization.name,
          kind: agentSession.kind,
          trigger: agentSession.trigger,
          createdAt: agentSession.createdAt,
        })
        .from(agentSession)
        .leftJoin(organization, eq(agentSession.organizationId, organization.id))
        .where(eq(agentSession.status, 'awaiting_approval'))
        .orderBy(desc(agentSession.createdAt))
        .limit(QUEUE_LIMIT),
    ]);

    return ok(c, AdminApprovalsOut, {
      pendingNotifications: pendingNotifications.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      pendingDiscounts: pendingDiscounts.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      stuckSessions: stuckSessions.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  },
);
