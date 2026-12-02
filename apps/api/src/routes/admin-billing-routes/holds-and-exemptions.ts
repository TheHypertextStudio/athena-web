/**
 * `@docket/api` — lifecycle-hold and billing-exemption sub-router for admin billing routes.
 *
 * Exposes `POST /:id/holds`, `DELETE /:id/holds/:holdId`, `POST /:id/billing-exemption`, and
 * `DELETE /:id/billing-exemption` (mounted under `/orgs`), delegating complimentary exemption
 * workflows to `exemptions-service.ts`.
 */
import { db, lifecycleHold } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';

import {
  AdminBillingExemptionOut,
  AdminHoldOut,
  GrantExemptionBody,
  PlaceHoldBody,
} from '../../admin-dto';
import type { AppEnv } from '../../context';
import { NotFoundError } from '../../error';
import { created, ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { requireStaffRole } from '../../permissions/staff-guard';
import {
  audit,
  holdParam,
  idParam,
  loadOrg,
  toExemptionOut,
  toHoldOut,
} from '../admin-serializers';

import { grantBillingExemption, revokeBillingExemption } from './exemptions-service';

/** Sub-router for legacy lifecycle holds and superadmin complimentary billing exemptions. */
export const adminHoldsAndExemptionsRoutes = new Hono<AppEnv>()
  .post(
    '/:id/holds',
    apiDoc({
      status: 201,
      tag: 'Admin',
      summary: 'Place a lifecycle hold on an org',
      response: AdminHoldOut,
      description: `Records a legacy organization lifecycle hold for compatibility with existing operator records.

**Behavior.** Verifies the org exists, then inserts a \`lifecycle_hold\` row with the required reason and acting operator. Billing reconciliation and product access ignore this record. Account deletion remains under the confirmed user Danger Zone flow. The Admin billing page no longer exposes this compatibility action.

**Side effects.** Creates the hold **and** writes a \`lifecycle_hold.placed\` operator audit event (subject = the org) capturing the hold id and reason.

**Access.** Behind \`staffMiddleware\`. Any staff tier may place a hold (it's a protective, reversible brake, not a billing change) — no \`requireStaffRole\` gate. Non-operator → \`403\`; anonymous → \`401\`.

**Related.** \`DELETE /admin/orgs/{id}/holds/{holdId}\` to release; \`GET /admin/metrics\` reports \`activeHolds\`.`,
    }),
    zParam(idParam),
    zJson(PlaceHoldBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      await loadOrg(id);
      const inserted = await db
        .insert(lifecycleHold)
        .values({ organizationId: id, reason, placedBy: staffUserId })
        .returning();
      const hold = inserted[0];
      /* v8 ignore next -- @preserve defensive: insert always returns the inserted row */
      if (!hold) throw new NotFoundError('Hold insert returned no row');
      await audit(db, staffUserId, 'lifecycle_hold.placed', 'organization', id, {
        holdId: hold.id,
        reason,
      });
      return created(c, AdminHoldOut, toHoldOut(hold), null);
    },
  )
  .delete(
    '/:id/holds/:holdId',
    apiDoc({
      tag: 'Admin',
      summary: 'Release a lifecycle hold',
      response: AdminHoldOut,
      description: `Releases a previously placed lifecycle hold, lifting the operator brake so the org can resume its normal retention pipeline.

**Behavior.** Conditionally updates the hold matched by \`holdId\` AND \`organizationId\` AND still un-released (\`releasedAt IS NULL\`), stamping \`releasedAt = now\`. Returns the released record. Returns \`404 not_found\` when no active hold matches those three conditions — including a hold already released (the guard makes release idempotent) or a hold/org-id mismatch. Once the last active hold is released the deletion sweep may again advance the org.

**Side effects.** Writes a \`lifecycle_hold.released\` operator audit event (subject = the org) referencing the hold id.

**Access.** Behind \`staffMiddleware\` (any staff tier). Non-operator → \`403\`; anonymous → \`401\`.

**Related.** \`POST /admin/orgs/{id}/holds\` to place a hold.`,
    }),
    zParam(holdParam),
    async (c) => {
      const { id, holdId } = c.req.valid('param');
      const { staffUserId } = c.get('staffCtx');
      const released = await db
        .update(lifecycleHold)
        .set({ releasedAt: new Date() })
        .where(
          and(
            eq(lifecycleHold.id, holdId),
            eq(lifecycleHold.organizationId, id),
            isNull(lifecycleHold.releasedAt),
          ),
        )
        .returning();
      const hold = released[0];
      if (!hold) throw new NotFoundError('Active hold not found');
      await audit(db, staffUserId, 'lifecycle_hold.released', 'organization', id, { holdId });
      return ok(c, AdminHoldOut, toHoldOut(hold));
    },
  )
  .post(
    '/:id/billing-exemption',
    requireStaffRole('superadmin'),
    apiDoc({
      tag: 'Admin',
      summary: 'Grant a billing exemption',
      response: AdminBillingExemptionOut,
      description: `Grants an organization permanent, free, Stripe-independent Docket Pro through the shared product capability catalog.

**Behavior.** Verifies the org exists and has no current Stripe subscription, then inserts the audited grant and an active complimentary Docket Pro entitlement. The same catalog grants shared work, integrations, MCP, Athena, and voice. A partial unique index enforces at most one active grant per organization.

**Side effects.** Creates the exemption **and** writes a \`billing.exemption_granted\` operator audit event (subject = the org) capturing the exemption id and reason.

**Access — superadmin only.** Gated by \`requireStaffRole('superadmin')\` because this is an indefinite revenue concession. \`support\` and \`finance\` receive \`403 forbidden\`.

**Related.** \`DELETE /admin/orgs/{id}/billing-exemption\` to revoke; \`GET /admin/orgs/{id}\` reports \`isBillingExempt\`.`,
    }),
    zParam(idParam),
    zJson(GrantExemptionBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      await loadOrg(id);
      const exemption = await grantBillingExemption(id, reason, staffUserId);
      return ok(c, AdminBillingExemptionOut, toExemptionOut(exemption));
    },
  )
  .delete(
    '/:id/billing-exemption',
    requireStaffRole('superadmin'),
    apiDoc({
      tag: 'Admin',
      summary: 'Revoke a billing exemption',
      response: AdminBillingExemptionOut,
      description: `Revokes an organization's active complimentary Docket Pro grant.

**Behavior.** Atomically updates the exemption row matched by \`organizationId\` AND still active (\`revokedAt IS NULL\`), stamping \`revokedAt = now\` and \`revokedBy = \` the acting operator, in one conditional \`UPDATE\`. Returns \`404 not_found\` when no active exemption matches — including an org with no exemption at all, or one already revoked (the guard makes revoke idempotent-safe: a second call 404s rather than double-firing). Returns the now-revoked record.

**Side effects.** Writes a \`billing.exemption_revoked\` operator audit event (subject = the org) referencing the exemption id.

**Access — superadmin only.** Same tier as granting. \`support\`/\`finance\` → \`403 forbidden\`; non-operators \`403\`; anonymous \`401\`.

**Related.** \`POST /admin/orgs/{id}/billing-exemption\` to grant.`,
    }),
    zParam(idParam),
    zJson(GrantExemptionBody),
    async (c) => {
      const { id } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const exemption = await revokeBillingExemption(id, reason, staffUserId);
      return ok(c, AdminBillingExemptionOut, toExemptionOut(exemption));
    },
  );
