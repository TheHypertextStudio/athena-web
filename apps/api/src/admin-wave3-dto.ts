/**
 * `@docket/api` — Wave 3 operator console DTOs (impersonation status, holds list, approvals queue).
 */
import { z } from 'zod';

import { AdminHoldOut, AdminImpersonationOut } from './admin-dto';

/** The calling operator's active impersonation session, if any (`GET /admin/impersonations/current`). */
export const AdminCurrentImpersonationOut = z.object({
  active: AdminImpersonationOut.extend({
    targetLabel: z.string().describe('Display name or email for the target account.'),
  }).nullable(),
});
/** Validated current-impersonation value. */
export type AdminCurrentImpersonationOut = z.infer<typeof AdminCurrentImpersonationOut>;

/** A page of lifecycle holds on an organization (`GET /admin/orgs/:id/holds`). */
export const AdminHoldPage = z.object({
  items: z.array(AdminHoldOut),
});
/** Validated hold-page value. */
export type AdminHoldPage = z.infer<typeof AdminHoldPage>;

/** Combined operator approvals queue (`GET /admin/approvals`). */
export const AdminApprovalsOut = z.object({
  pendingNotifications: z.array(
    z.object({
      id: z.string(),
      subject: z.string(),
      status: z.string(),
      priority: z.string(),
      createdAt: z.string(),
    }),
  ),
  pendingDiscounts: z.array(
    z.object({
      id: z.string(),
      organizationId: z.string(),
      organizationName: z.string(),
      programKey: z.string(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
  stuckSessions: z.array(
    z.object({
      id: z.string(),
      organizationId: z.string().nullable(),
      organizationName: z.string().nullable(),
      kind: z.string(),
      trigger: z.string(),
      createdAt: z.string(),
    }),
  ),
});
/** Validated approvals-queue value. */
export type AdminApprovalsOut = z.infer<typeof AdminApprovalsOut>;
