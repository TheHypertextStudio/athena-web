import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORKSPACE_ROOT } from '../workspace';

describe('billing deployment policy', () => {
  const workflow = readFileSync(resolve(WORKSPACE_ROOT, '.github/workflows/deploy.yml'), 'utf8');

  it('passes the Stripe duplicate-subscription attestation into the API revision', () => {
    expect(workflow).toContain(
      'STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT: "${{ vars.STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT }}"',
    );
  });

  it('passes the explicit scheduled reconciliation rollout mode into the API revision', () => {
    expect(workflow).toContain(
      'BILLING_RECONCILIATION_MODE: "${{ vars.BILLING_RECONCILIATION_MODE }}"',
    );
  });

  it('passes the Better Auth billing canary allowlist into the API revision', () => {
    expect(workflow).toContain('BILLING_CANARY_EMAILS: "${{ vars.BILLING_CANARY_EMAILS }}"');
  });
});

describe('production billing audit policy', () => {
  const auditWorkflowPath = resolve(
    WORKSPACE_ROOT,
    '.github/workflows/billing-production-audit.yml',
  );
  const auditWorkflow = existsSync(auditWorkflowPath)
    ? readFileSync(auditWorkflowPath, 'utf8')
    : '';

  it('reads the Cloudflare production Workers with the production environment token', () => {
    expect(auditWorkflow).toContain('workflow_dispatch:');
    expect(auditWorkflow).toContain("cron: '17 * * * *'");
    expect(auditWorkflow).toContain('environment: production');
    expect(auditWorkflow).toContain('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}');
    expect(auditWorkflow).toContain('docket-api-production/settings');
    expect(auditWorkflow).toContain('docket-athena-runner/schedules');
    expect(auditWorkflow).not.toMatch(/\bgcloud\b/);
    expect(auditWorkflow).not.toContain('google-github-actions/auth');
  });

  it('keeps the production audit read-only and Checkout disabled', () => {
    expect(auditWorkflow).toMatch(/BILLING_ENABLED:\s+['"]?false['"]?/);
    expect(auditWorkflow).toContain('pnpm exec tsx scripts/billing-launch-audit.ts');
    expect(auditWorkflow).not.toMatch(/wrangler\s+(deploy|secret)/);
  });

  it('publishes sanitized audit and failed-action diagnostics with bounded retention', () => {
    expect(auditWorkflow).toContain('billing-production-audit');
    expect(auditWorkflow).toContain('billing-provider-errors.json');
    expect(auditWorkflow).toContain('billing-provider-read-probe.json');
    expect(auditWorkflow).toContain('accountMatchesExpected:');
    expect(auditWorkflow).toContain('billing-runtime-rollout.json');
    expect(auditWorkflow).toContain('pnpm exec tsx scripts/billing-runtime-rollout.ts');
    expect(auditWorkflow).toContain('retention-days: 7');
    expect(auditWorkflow).toContain('if-no-files-found: error');
    expect(auditWorkflow).not.toContain('error.message //');
  });

  it('proves the deployed kill switch and reconciliation mode against the Worker configuration', () => {
    expect(auditWorkflow).toContain('--api-config apps/api/wrangler.jsonc');
    expect(auditWorkflow).toContain('--api-settings "$reads/api-settings.json"');
    expect(auditWorkflow).toContain('--runner-schedules "$reads/runner-schedules.json"');
    expect(auditWorkflow).toContain("if: steps.rollout.outputs.observing == 'true'");
    expect(auditWorkflow).toContain('set +x');
  });
});
