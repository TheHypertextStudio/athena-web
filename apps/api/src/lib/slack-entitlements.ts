/**
 * `@docket/api` — Free, Paid, and deferred Phase 4 entitlement gates for Slack features.
 *
 * @remarks
 * Mirrors the settled plan-gating boundary in
 * `docs/design/proposals/2026-12-28-slack-integration-design-brief.md`:
 * individual source-of-truth workflows are Free, team-wide automation and living
 * Canvases require an active paid `shared_work` entitlement, and Phase 4 Athena
 * capabilities remain disabled during Phases 1–3.
 */
import {
  resolveProductCapability,
  type ProductCapabilityEntitlement,
} from '@docket/billing/application/entitlement';
import { db, type Database } from '@docket/db';

import { ApiError, NotFoundError } from '../error';
import { assertProductCapability } from '../product-capability';

/** Slack capabilities included on the Free plan. */
export const SLACK_FREE_FEATURES = [
  'quick_capture',
  'slack_thread_attachment',
  'anchor_cards',
  'link_unfurling',
  'app_home',
  'presence_sync',
  'slash_commands',
] as const;

/** Slack capabilities gated behind an active paid organization product (`shared_work`). */
export const SLACK_PAID_FEATURES = ['channel_canvases', 'workflow_steps', 'bound_threads'] as const;

/** Phase 4 Slack capabilities disabled in Phases 1–3 regardless of plan. */
export const SLACK_DEFERRED_FEATURES = [
  'athena_assistant',
  'slack_connect_reply',
  'huddle_synthesis',
] as const;

/** All catalogued Slack integration features. */
export const SLACK_FEATURES = [
  ...SLACK_FREE_FEATURES,
  ...SLACK_PAID_FEATURES,
  ...SLACK_DEFERRED_FEATURES,
] as const;

/** A Slack feature included on the Free plan. */
export type SlackFreeFeature = (typeof SLACK_FREE_FEATURES)[number];

/** A Slack feature gated behind an active paid plan. */
export type SlackPaidFeature = (typeof SLACK_PAID_FEATURES)[number];

/** A Phase 4 Slack feature disabled during Phases 1–3. */
export type SlackDeferredFeature = (typeof SLACK_DEFERRED_FEATURES)[number];

/** Any catalogued Slack integration feature key. */
export type SlackFeature = (typeof SLACK_FEATURES)[number];

/** Entitlement tier governing one Slack feature. */
export type SlackFeatureTier = 'free' | 'paid' | 'deferred';

/** Entitlement map from every Slack feature key to its governing tier. */
export const SLACK_FEATURE_TIERS: Readonly<Record<SlackFeature, SlackFeatureTier>> = {
  quick_capture: 'free',
  slack_thread_attachment: 'free',
  anchor_cards: 'free',
  link_unfurling: 'free',
  app_home: 'free',
  presence_sync: 'free',
  slash_commands: 'free',
  channel_canvases: 'paid',
  workflow_steps: 'paid',
  bound_threads: 'paid',
  athena_assistant: 'deferred',
  slack_connect_reply: 'deferred',
  huddle_synthesis: 'deferred',
};

/** One resolved Slack feature availability entry for an organization. */
export interface SlackCapabilityEntry {
  readonly feature: SlackFeature;
  readonly tier: SlackFeatureTier;
  readonly allowed: boolean;
}

/** Complete Slack capability snapshot for one organization. */
export interface SlackOrgCapabilities {
  readonly organizationId: string;
  readonly hasPaidPlan: boolean;
  readonly entitlementKind: Exclude<ProductCapabilityEntitlement['kind'], 'organization-not-found'>;
  readonly features: Readonly<Record<SlackFeature, boolean>>;
  readonly entries: readonly SlackCapabilityEntry[];
}

/** Application-owned error raised when a deferred Phase 4 Slack feature is requested. */
export class SlackFeatureDeferredError extends ApiError {
  /** Deferred Slack feature key that was requested. */
  readonly feature: SlackDeferredFeature;

  /**
   * Create a fail-closed error for a deferred Slack feature.
   *
   * @param feature - The deferred feature key that cannot run in Phases 1–3.
   */
  constructor(feature: SlackDeferredFeature) {
    super(403, 'forbidden', 'This Slack feature is not available yet.');
    this.feature = feature;
  }
}

/** Type guard identifying Phase 4 deferred Slack features. */
export function isSlackDeferredFeature(feature: SlackFeature): feature is SlackDeferredFeature {
  return SLACK_FEATURE_TIERS[feature] === 'deferred';
}

/**
 * Return the entitlement tier governing one Slack feature.
 *
 * @param feature - Slack feature key to classify.
 * @returns `'free'`, `'paid'`, or `'deferred'`.
 */
export function slackFeatureTier(feature: SlackFeature): SlackFeatureTier {
  return SLACK_FEATURE_TIERS[feature];
}

/**
 * Pure check for whether a Slack feature may run given paid-plan ownership.
 *
 * @param feature - Slack feature key to evaluate.
 * @param hasPaidPlan - Whether the organization holds an active `shared_work` entitlement.
 * @returns `true` for Free features and Paid features with an active paid plan; always `false` for deferred features.
 */
export function isSlackFeatureAllowed(feature: SlackFeature, hasPaidPlan: boolean): boolean {
  const tier = slackFeatureTier(feature);
  switch (tier) {
    case 'free':
      return true;
    case 'paid':
      return hasPaidPlan;
    case 'deferred':
      return false;
    /* v8 ignore start -- @preserve exhaustive: every SlackFeatureTier is handled above */
    default: {
      const exhaustive: never = tier;
      return exhaustive;
    }
    /* v8 ignore stop */
  }
}

/**
 * Assert that an organization is allowed to execute one Slack feature.
 *
 * @remarks
 * Free features return immediately without querying billing tables. Deferred Phase 4 features
 * always throw {@link SlackFeatureDeferredError}. Paid features delegate directly to
 * {@link assertProductCapability} using the existing `shared_work` capability.
 *
 * @param organizationId - Organization requesting the Slack feature.
 * @param feature - Slack feature key being invoked.
 * @param database - Database or transaction owning the entitlement snapshot.
 * @throws {SlackFeatureDeferredError} When the feature is deferred to Phase 4.
 * @throws {ProductRequiredError} When a paid feature lacks an active paid product.
 * @throws {BillingGraceExpiredError} When the organization's payment grace period expired.
 * @throws {NotFoundError} When the organization does not exist.
 */
export async function assertSlackFeatureAllowed(
  organizationId: string,
  feature: SlackFeature,
  database: Database = db,
): Promise<void> {
  const tier = slackFeatureTier(feature);
  if (tier === 'free') return;
  if (isSlackDeferredFeature(feature)) {
    throw new SlackFeatureDeferredError(feature);
  }
  await assertProductCapability(organizationId, 'shared_work', database);
}

/**
 * List the resolved availability of every Slack feature for one organization.
 *
 * @param organizationId - Organization whose Slack capabilities are being queried.
 * @param database - Database or transaction owning the entitlement snapshot.
 * @returns Per-feature capability map and ordered entries.
 * @throws {NotFoundError} When the organization does not exist.
 */
export async function listSlackCapabilitiesForOrg(
  organizationId: string,
  database: Database = db,
): Promise<SlackOrgCapabilities> {
  const entitlement = await resolveProductCapability(database, organizationId, 'shared_work');
  if (entitlement.kind === 'organization-not-found') {
    throw new NotFoundError('Organization not found');
  }
  const hasPaidPlan = entitlement.kind === 'entitled';
  const entries: SlackCapabilityEntry[] = SLACK_FEATURES.map((feature) => ({
    feature,
    tier: slackFeatureTier(feature),
    allowed: isSlackFeatureAllowed(feature, hasPaidPlan),
  }));
  const features = Object.fromEntries(
    entries.map((entry) => [entry.feature, entry.allowed]),
  ) as Record<SlackFeature, boolean>;
  return {
    organizationId,
    hasPaidPlan,
    entitlementKind: entitlement.kind,
    features,
    entries,
  };
}
