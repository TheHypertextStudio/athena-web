/** Product-capability eligibility backed by the migrated database schema. */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import {
  PRODUCT_CAPABILITIES,
  type ProductEntitlementSource,
  type ProductEntitlementStatus,
} from '../../src/contracts';

import {
  resolveProductCapability,
  resolveProductCapabilitySnapshot,
} from '../../src/application/entitlement';
import { getMigratedDb } from '../support/db';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
});

type LifecycleState = (typeof schema.organization.$inferSelect)['lifecycleState'];

/** Create an organization whose data lifecycle is independent of product ownership. */
async function seedOrg(lifecycleState: LifecycleState = 'active'): Promise<string> {
  const slug = `product-${Math.random().toString(36).slice(2, 10)}`;
  const rows = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState })
    .returning({ id: schema.organization.id });
  const row = rows[0];
  if (!row) throw new Error('failed to seed an organization');
  return row.id;
}

/** Give an organization Docket Pro in a chosen ownership state. */
async function seedDocketPro(
  organizationId: string,
  status: ProductEntitlementStatus,
  source: ProductEntitlementSource = 'stripe',
  graceEndsAt?: Date,
): Promise<void> {
  await db.insert(schema.organizationProductEntitlement).values({
    organizationId,
    productKey: 'docket_pro',
    status,
    source,
    graceEndsAt,
  });
}

describe('Docket Pro capabilities', () => {
  it('derives access from one entitlement snapshot at the exact grace boundary', () => {
    const boundary = new Date('2026-09-01T00:00:00.000Z');
    const snapshot = [
      {
        productKey: 'docket_pro',
        status: 'past_due',
        source: 'stripe',
        graceEndsAt: boundary,
      },
    ] as const;

    expect(
      resolveProductCapabilitySnapshot(snapshot, 'shared_work', new Date(boundary.getTime() - 1)),
    ).toMatchObject({ kind: 'entitled' });
    expect(resolveProductCapabilitySnapshot(snapshot, 'shared_work', boundary)).toEqual({
      kind: 'grace-expired',
    });
  });

  it('grants shared work and every paid module from one product catalog', () => {
    expect(PRODUCT_CAPABILITIES).toEqual(['shared_work', 'integrations', 'mcp', 'athena', 'voice']);
  });

  it.each(PRODUCT_CAPABILITIES)('grants %s from one active product record', async (capability) => {
    const orgId = await seedOrg();
    await seedDocketPro(orgId, 'active');

    await expect(resolveProductCapability(db, orgId, capability)).resolves.toEqual({
      kind: 'entitled',
      productKey: 'docket_pro',
      source: 'stripe',
    });
  });

  it('grants capabilities during the Docket Pro trial', async () => {
    const orgId = await seedOrg();
    await seedDocketPro(orgId, 'trialing');

    await expect(resolveProductCapability(db, orgId, 'athena')).resolves.toMatchObject({
      kind: 'entitled',
      productKey: 'docket_pro',
    });
  });

  it('keeps capabilities during the seven-day payment grace period', async () => {
    const orgId = await seedOrg();
    await seedDocketPro(orgId, 'past_due', 'stripe', new Date('2026-09-01T00:00:00.000Z'));

    await expect(
      resolveProductCapability(db, orgId, 'athena', new Date('2026-08-31T23:59:59.000Z')),
    ).resolves.toMatchObject({ kind: 'entitled' });
  });

  it('ends capabilities at the exact seven-day grace boundary', async () => {
    const orgId = await seedOrg();
    const boundary = new Date('2026-09-01T00:00:00.000Z');
    await seedDocketPro(orgId, 'past_due', 'stripe', boundary);

    await expect(resolveProductCapability(db, orgId, 'athena', boundary)).resolves.toEqual({
      kind: 'grace-expired',
    });
  });

  it.each([
    ['past_due', new Date('2026-08-30T00:00:00.000Z'), 'grace-expired'],
    ['canceled', undefined, 'product-required'],
  ] as const)(
    'does not grant capabilities after %s access ends',
    async (status, graceEndsAt, kind) => {
      const orgId = await seedOrg();
      await seedDocketPro(orgId, status, 'stripe', graceEndsAt);

      await expect(
        resolveProductCapability(db, orgId, 'athena', new Date('2026-08-31T00:00:00.000Z')),
      ).resolves.toEqual({ kind });
    },
  );

  it('keeps organization lifecycle separate from product ownership', async () => {
    const orgId = await seedOrg('export_window');
    await seedDocketPro(orgId, 'active');

    await expect(resolveProductCapability(db, orgId, 'mcp')).resolves.toMatchObject({
      kind: 'entitled',
    });
  });

  it.each(PRODUCT_CAPABILITIES)(
    'grants %s from an active Docket for Teams product record',
    async (capability) => {
      const orgId = await seedOrg();
      await db.insert(schema.organizationProductEntitlement).values({
        organizationId: orgId,
        productKey: 'docket_teams',
        status: 'active',
        source: 'stripe',
      });

      await expect(resolveProductCapability(db, orgId, capability)).resolves.toEqual({
        kind: 'entitled',
        productKey: 'docket_teams',
        source: 'stripe',
      });
    },
  );
});

describe('complimentary Docket Pro', () => {
  it.each(PRODUCT_CAPABILITIES)(
    'grants complimentary %s with explicit provenance',
    async (capability) => {
      const orgId = await seedOrg();
      await seedDocketPro(orgId, 'active', 'complimentary');

      await expect(resolveProductCapability(db, orgId, capability)).resolves.toEqual({
        kind: 'entitled',
        productKey: 'docket_pro',
        source: 'complimentary',
      });
    },
  );

  it('does not leak a complimentary product to another organization', async () => {
    const complimentaryOrgId = await seedOrg();
    const otherOrgId = await seedOrg();
    await seedDocketPro(complimentaryOrgId, 'active', 'complimentary');

    await expect(resolveProductCapability(db, otherOrgId, 'voice')).resolves.toEqual({
      kind: 'product-required',
    });
  });
});

describe('an organization that is not there', () => {
  it('is reported as missing rather than as a purchase opportunity', async () => {
    await expect(resolveProductCapability(db, 'org_does_not_exist', 'athena')).resolves.toEqual({
      kind: 'organization-not-found',
    });
  });

  it('stays missing after the organization is deleted', async () => {
    const orgId = await seedOrg();
    await db.delete(schema.organization).where(eq(schema.organization.id, orgId));

    await expect(resolveProductCapability(db, orgId, 'athena')).resolves.toEqual({
      kind: 'organization-not-found',
    });
  });
});
