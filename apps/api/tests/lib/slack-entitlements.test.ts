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
  isSlackDeferredFeature,
  isSlackFeatureAllowed,
  listSlackCapabilitiesForOrg,
  SLACK_DEFERRED_FEATURES,
  SLACK_FREE_FEATURES,
  SLACK_PAID_FEATURES,
  SlackFeatureDeferredError,
  slackFeatureTier,
} from '../../src/lib/slack-entitlements';

const ORG_ID = '01KY1N724K30F3MCPQMRC7GVD3';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slackFeatureTier and pure checks', () => {
  it.each(SLACK_FREE_FEATURES)('classifies %s as free and always allowed', (feature) => {
    expect(slackFeatureTier(feature)).toBe('free');
    expect(isSlackDeferredFeature(feature)).toBe(false);
    expect(isSlackFeatureAllowed(feature, false)).toBe(true);
    expect(isSlackFeatureAllowed(feature, true)).toBe(true);
  });

  it.each(SLACK_PAID_FEATURES)('classifies %s as paid and gated by paid plan', (feature) => {
    expect(slackFeatureTier(feature)).toBe('paid');
    expect(isSlackDeferredFeature(feature)).toBe(false);
    expect(isSlackFeatureAllowed(feature, false)).toBe(false);
    expect(isSlackFeatureAllowed(feature, true)).toBe(true);
  });

  it.each(SLACK_DEFERRED_FEATURES)('classifies %s as deferred and always disallowed', (feature) => {
    expect(slackFeatureTier(feature)).toBe('deferred');
    expect(isSlackDeferredFeature(feature)).toBe(true);
    expect(isSlackFeatureAllowed(feature, false)).toBe(false);
    expect(isSlackFeatureAllowed(feature, true)).toBe(false);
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
    await expect(assertSlackFeatureAllowed(ORG_ID, 'channel_canvases')).rejects.toBeInstanceOf(
      BillingGraceExpiredError,
    );
  });

  it.each(SLACK_DEFERRED_FEATURES)(
    'rejects deferred feature %s with an application-owned 403 error',
    async (feature) => {
      const error: unknown = await assertSlackFeatureAllowed(ORG_ID, feature).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(SlackFeatureDeferredError);
      expect(error).toMatchObject({
        status: 403,
        code: 'forbidden',
        feature,
        message: 'This Slack feature is not available yet.',
      });
      expect(assertProductCapability).not.toHaveBeenCalled();
    },
  );
});

describe('listSlackCapabilitiesForOrg', () => {
  it('enables Free and Paid features while keeping deferred features off for entitled orgs', async () => {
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
    for (const feature of SLACK_DEFERRED_FEATURES) {
      expect(result.features[feature]).toBe(false);
    }
    expect(result.entries).toHaveLength(
      SLACK_FREE_FEATURES.length + SLACK_PAID_FEATURES.length + SLACK_DEFERRED_FEATURES.length,
    );
  });

  it('enables only Free features for unpaid organizations', async () => {
    resolveProductCapability.mockResolvedValue({ kind: 'product-required' });

    const result = await listSlackCapabilitiesForOrg(ORG_ID);
    expect(result.hasPaidPlan).toBe(false);
    expect(result.entitlementKind).toBe('product-required');
    for (const feature of SLACK_FREE_FEATURES) {
      expect(result.features[feature]).toBe(true);
    }
    for (const feature of SLACK_PAID_FEATURES) {
      expect(result.features[feature]).toBe(false);
    }
    for (const feature of SLACK_DEFERRED_FEATURES) {
      expect(result.features[feature]).toBe(false);
    }
  });

  it('treats grace-expired organizations as unpaid', async () => {
    resolveProductCapability.mockResolvedValue({ kind: 'grace-expired' });

    const result = await listSlackCapabilitiesForOrg(ORG_ID);
    expect(result.hasPaidPlan).toBe(false);
    expect(result.entitlementKind).toBe('grace-expired');
    expect(result.features.bound_threads).toBe(false);
    expect(result.features.quick_capture).toBe(true);
  });

  it('throws NotFoundError when the organization does not exist', async () => {
    resolveProductCapability.mockResolvedValue({ kind: 'organization-not-found' });
    await expect(listSlackCapabilitiesForOrg(ORG_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});
