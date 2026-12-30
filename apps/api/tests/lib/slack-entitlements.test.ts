import { beforeEach, describe, expect, it, vi } from 'vitest';

const { assertProductCapability, resolveProductCapability } = vi.hoisted(() => ({
  assertProductCapability: vi.fn(),
  resolveProductCapability: vi.fn(),
}));

vi.mock('../../src/product-capability', () => ({
  assertProductCapability,
}));

vi.mock('@docket/billing/application/entitlement', () => ({
  resolveProductCapability,
}));

vi.mock('@docket/db', () => ({
  db: {},
}));

import { BillingGraceExpiredError, NotFoundError, ProductRequiredError } from '../../src/error';
import {
  assertSlackFeatureAllowed,
  isSlackFeatureAllowed,
  listSlackCapabilitiesForOrg,
  SLACK_DEFERRED_FEATURES,
  SLACK_FREE_FEATURES,
  SLACK_PAID_FEATURES,
  slackFeatureTier,
} from '../../src/lib/slack-entitlements';

const ORG_ID = '01KY1N724K30F3MCPQMRC7GVD3';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slackFeatureTier and pure checks', () => {
  it('keeps no features deferred once Phase 4 is active', () => {
    expect(SLACK_DEFERRED_FEATURES).toEqual([]);
  });

  it.each(SLACK_FREE_FEATURES)('classifies %s as free and always allowed', (feature) => {
    expect(slackFeatureTier(feature)).toBe('free');
    expect(isSlackFeatureAllowed(feature, false)).toBe(true);
    expect(isSlackFeatureAllowed(feature, true)).toBe(true);
  });

  it.each(SLACK_PAID_FEATURES)('classifies %s as paid and gated by paid plan', (feature) => {
    expect(slackFeatureTier(feature)).toBe('paid');
    expect(isSlackFeatureAllowed(feature, false)).toBe(false);
    expect(isSlackFeatureAllowed(feature, true)).toBe(true);
  });
});

describe('assertSlackFeatureAllowed', () => {
  it.each(SLACK_FREE_FEATURES)(
    'allows free feature %s without querying billing',
    async (feature) => {
      await expect(assertSlackFeatureAllowed(ORG_ID, feature)).resolves.toBeUndefined();
      expect(assertProductCapability).not.toHaveBeenCalled();
    },
  );

  it.each(SLACK_PAID_FEATURES)(
    'checks shared_work entitlement for paid feature %s and allows active plans',
    async (feature) => {
      assertProductCapability.mockResolvedValue(undefined);
      await expect(assertSlackFeatureAllowed(ORG_ID, feature)).resolves.toBeUndefined();
      expect(assertProductCapability).toHaveBeenCalledWith(
        ORG_ID,
        'shared_work',
        expect.anything(),
      );
    },
  );

  it.each(SLACK_PAID_FEATURES)(
    'propagates ProductRequiredError for unpaid org requesting %s',
    async (feature) => {
      assertProductCapability.mockRejectedValue(new ProductRequiredError());
      await expect(assertSlackFeatureAllowed(ORG_ID, feature)).rejects.toBeInstanceOf(
        ProductRequiredError,
      );
    },
  );

  it('propagates BillingGraceExpiredError when payment grace ended', async () => {
    assertProductCapability.mockRejectedValue(new BillingGraceExpiredError());
    await expect(assertSlackFeatureAllowed(ORG_ID, 'athena_assistant')).rejects.toBeInstanceOf(
      BillingGraceExpiredError,
    );
  });
});

describe('listSlackCapabilitiesForOrg', () => {
  it('enables Free and Paid (including Phase 4 Athena) features for entitled orgs', async () => {
    resolveProductCapability.mockResolvedValue({
      kind: 'entitled',
      productKey: 'docket_pro',
      source: 'stripe',
    });

    const result = await listSlackCapabilitiesForOrg(ORG_ID);
    expect(result.organizationId).toBe(ORG_ID);
    expect(result.hasPaidPlan).toBe(true);
    expect(result.entitlementKind).toBe('entitled');
    for (const feature of SLACK_FREE_FEATURES) {
      expect(result.features[feature]).toBe(true);
    }
    for (const feature of SLACK_PAID_FEATURES) {
      expect(result.features[feature]).toBe(true);
    }
    expect(result.entries).toHaveLength(SLACK_FREE_FEATURES.length + SLACK_PAID_FEATURES.length);
  });

  it('disables Paid features including Athena for free orgs', async () => {
    resolveProductCapability.mockResolvedValue({
      kind: 'not-entitled',
      reason: 'no-active-entitlement',
    });
    const result = await listSlackCapabilitiesForOrg(ORG_ID);
    expect(result.hasPaidPlan).toBe(false);
    for (const feature of SLACK_FREE_FEATURES) {
      expect(result.features[feature]).toBe(true);
    }
    for (const feature of SLACK_PAID_FEATURES) {
      expect(result.features[feature]).toBe(false);
    }
  });

  it('throws NotFoundError when organization does not exist', async () => {
    resolveProductCapability.mockResolvedValue({ kind: 'organization-not-found' });
    await expect(listSlackCapabilitiesForOrg(ORG_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});
