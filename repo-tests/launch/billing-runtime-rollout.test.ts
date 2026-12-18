import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  evaluateBillingRuntimeRollout,
  observationFromCloudflare,
  parseJsonc,
  type BillingRuntimeObservation,
} from '../../scripts/billing-runtime-rollout';

function observation(
  dispatcher: Partial<BillingRuntimeObservation['dispatcher']> = {},
): BillingRuntimeObservation {
  return {
    generatedAt: '2026-12-18T17:17:00.000Z',
    revision: 'c52f0c3',
    serviceUrl: 'https://api.example',
    checkoutEnabled: false,
    reconciliationMode: 'shadow',
    expectedReconciliationMode: 'shadow',
    stripeAccountId: 'acct_hypertext',
    expectedStripeAccountId: 'acct_hypertext',
    dispatcher: {
      worker: 'docket-athena-runner',
      crons: ['* * * * *'],
      cronModeBound: true,
      cronSecretBound: true,
      ...dispatcher,
    },
  };
}

function settings(bindings: readonly object[]): unknown {
  return { success: true, result: { bindings } };
}

describe('evaluateBillingRuntimeRollout', () => {
  it.each([
    ['public Checkout', { checkoutEnabled: true }, 'checkout_enabled'],
    ['the wrong reconciliation mode', { reconciliationMode: 'active' }, 'reconciliation_mode'],
    ['the wrong Stripe account', { stripeAccountId: 'acct_other' }, 'stripe_account'],
  ] as const)('rejects %s', (_name, change, problem) => {
    const report = evaluateBillingRuntimeRollout({ ...observation(), ...change });

    expect(report.passed).toBe(false);
    expect(report.mismatches).toContain(problem);
  });

  it.each([
    ['a runner without its dispatch cron', { crons: [] }, 'dispatcher_cron'],
    ['a runner without a dispatch mode', { cronModeBound: false }, 'dispatcher_unconfigured'],
    ['a runner without the cron secret', { cronSecretBound: false }, 'dispatcher_unconfigured'],
  ] as const)('rejects %s while reconciliation reads', (_name, change, problem) => {
    const report = evaluateBillingRuntimeRollout(observation(change));

    expect(report.passed).toBe(false);
    expect(report.mismatches).toContain(problem);
  });

  it('accepts a configured dispatcher in shadow mode and asks for the provider audit', () => {
    const report = evaluateBillingRuntimeRollout(observation());

    expect(report).toMatchObject({ passed: true, observing: true, mismatches: [] });
  });

  it('accepts reconciliation that is off as configured without judging the dispatcher', () => {
    const report = evaluateBillingRuntimeRollout({
      ...observation({ crons: [], cronModeBound: false }),
      reconciliationMode: 'off',
      expectedReconciliationMode: 'off',
    });

    expect(report).toMatchObject({ passed: true, observing: false, mismatches: [] });
  });

  it('rejects a production Worker that drifted from the configured mode', () => {
    const report = evaluateBillingRuntimeRollout({
      ...observation(),
      reconciliationMode: 'off',
      expectedReconciliationMode: 'shadow',
    });

    expect(report.passed).toBe(false);
    expect(report.mismatches).toEqual(['reconciliation_mode']);
  });
});

describe('observationFromCloudflare', () => {
  it('reads deployed vars from plain-text bindings and only the presence of secrets', () => {
    const result = observationFromCloudflare({
      generatedAt: '2026-12-18T17:17:00.000Z',
      revision: 'c52f0c3',
      serviceUrl: 'https://api.example',
      apiConfig: parseJsonc(`{
        // Production Worker configuration.
        "vars": {
          "API_URL": "https://api.example", /* a URL keeps its slashes */
          "BILLING_RECONCILIATION_MODE": "off",
          "STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID": "acct_hypertext",
        },
      }`),
      apiSettings: settings([
        { name: 'BILLING_ENABLED', type: 'plain_text', text: 'false' },
        { name: 'BILLING_RECONCILIATION_MODE', type: 'plain_text', text: 'off' },
        { name: 'STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID', type: 'plain_text', text: 'acct_hypertext' },
        { name: 'STRIPE_SECRET_KEY', type: 'secret_text' },
      ]),
      runnerWorker: 'docket-athena-runner',
      runnerSettings: settings([{ name: 'CRON_SECRET', type: 'secret_text' }]),
      runnerSchedules: { success: true, result: { schedules: [{ cron: '* * * * *' }] } },
    });

    expect(result).toMatchObject({
      checkoutEnabled: false,
      reconciliationMode: 'off',
      expectedReconciliationMode: 'off',
      stripeAccountId: 'acct_hypertext',
      expectedStripeAccountId: 'acct_hypertext',
      dispatcher: { crons: ['* * * * *'], cronModeBound: false, cronSecretBound: true },
    });
  });

  it('refuses a failed Cloudflare read instead of treating it as an empty Worker', () => {
    expect(() =>
      observationFromCloudflare({
        generatedAt: '2026-12-18T17:17:00.000Z',
        revision: 'c52f0c3',
        serviceUrl: 'https://api.example',
        apiConfig: {},
        apiSettings: { success: false, errors: [{ code: 10000 }] },
        runnerWorker: 'docket-athena-runner',
        runnerSettings: settings([]),
        runnerSchedules: { success: true, result: { schedules: [] } },
      }),
    ).toThrow('Cloudflare did not return the Worker settings.');
  });
});

describe('parseJsonc', () => {
  it('reads the production Worker configuration the audit compares against', () => {
    const config = parseJsonc(
      readFileSync(resolve(import.meta.dirname, '../../apps/api/wrangler.jsonc'), 'utf8'),
    ) as { vars: Record<string, string> };

    expect(config.vars['BILLING_RECONCILIATION_MODE']).toMatch(/^(off|shadow|active)$/);
    expect(config.vars['STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID']).toMatch(/^acct_/);
  });

  it('rejects an unterminated block comment', () => {
    expect(() => parseJsonc('{ /* open')).toThrow(SyntaxError);
  });
});
