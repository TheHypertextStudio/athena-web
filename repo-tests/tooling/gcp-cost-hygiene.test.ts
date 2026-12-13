import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  applyArtifactRegistryCleanupPolicy,
  artifactRegistryCleanupArgs,
  buildArtifactRegistryCleanupPolicies,
  isArtifactRegistryPrerequisiteError,
} from '../../scripts/bootstrap/artifact-registry';
import type { BootstrapConfig } from '../../scripts/bootstrap/contract';
import { ensureArtifactRegistry } from '../../scripts/bootstrap/gcp-provision';
import {
  formatGcpCostHygieneSummary,
  isBillingDisabledError,
  parseGcpCostHygieneArgs,
  runGcpCostHygiene,
} from '../../scripts/gcp-cost-hygiene';
import { pushCloudSecret } from '../../scripts/integrations-setup/cloud';
import {
  destroySupersededSecretVersions,
  parseSecretVersionId,
  selectSupersededEnabledVersions,
} from '../../scripts/integrations-setup/secret-versions';

const SAMPLE_BOOTSTRAP_CFG: BootstrapConfig = {
  project: 'athena-services',
  projectNumber: '123456789',
  region: 'us-central1',
  repo: 'TheHypertextStudio/athena-web',
  domain: 'clearthedocket.com',
  webUrl: 'https://clearthedocket.com',
  apiUrl: 'https://api.clearthedocket.com',
  adminUrl: 'https://admin.clearthedocket.com',
  neonProjectId: 'neon-proj',
  workspaceDomain: 'hypertext.studio',
  neonApiKey: null,
  databaseUrl: 'postgres://unused',
  databaseUrlUnpooled: 'postgres://unused',
};

describe('Artifact Registry cleanup policy', () => {
  it('keeps the 5 most recent versions and expires untagged and older images after 7 days', () => {
    const policies = buildArtifactRegistryCleanupPolicies();

    expect(policies).toEqual([
      {
        name: 'keep-recent-tagged-versions',
        action: { type: 'KEEP' },
        mostRecentVersions: { keepCount: 5 },
      },
      {
        name: 'delete-untagged-digests',
        action: { type: 'DELETE' },
        condition: { tagState: 'UNTAGGED', olderThan: '7d' },
      },
      {
        name: 'delete-old-tagged-images',
        action: { type: 'DELETE' },
        condition: { tagState: 'TAGGED', olderThan: '7d' },
      },
    ]);
    for (const policy of policies) {
      expect(Boolean(policy.condition) !== Boolean(policy.mostRecentVersions)).toBe(true);
    }
  });

  it('writes the policy file, runs gcloud with --no-dry-run, and removes the temp file', () => {
    let observedArgs: readonly string[] = [];
    let observedPolicyJson = '';
    let tempPolicyPath = '';

    const result = applyArtifactRegistryCleanupPolicy(
      { project: 'athena-services', region: 'us-central1', repository: 'docket' },
      {
        runner: (_file, args) => {
          observedArgs = args;
          const policyFlag = args.find((arg) => arg.startsWith('--policy='));
          tempPolicyPath = policyFlag ? policyFlag.slice('--policy='.length) : '';
          observedPolicyJson = readFileSync(tempPolicyPath, 'utf8');
          return '';
        },
      },
    );

    expect(result.applied).toBe(true);
    expect(result.skippedPermissionDenied).toBe(false);
    expect(observedArgs).toEqual(
      artifactRegistryCleanupArgs(
        { project: 'athena-services', region: 'us-central1', repository: 'docket' },
        tempPolicyPath,
      ),
    );
    expect(observedArgs).toContain('--no-dry-run');
    expect(JSON.parse(observedPolicyJson)).toEqual(buildArtifactRegistryCleanupPolicies());
    expect(existsSync(tempPolicyPath)).toBe(false);
  });

  it('distinguishes missing IAM permissions from BILLING_DISABLED in best-effort mode', () => {
    const warnings: string[] = [];
    const iamError = new Error('PERMISSION_DENIED: artifactregistry.repositories.update denied');

    const skipped = applyArtifactRegistryCleanupPolicy(
      { project: 'athena-services', region: 'us-central1' },
      {
        bestEffort: true,
        onWarn: (message) => warnings.push(message),
        runner: () => {
          throw iamError;
        },
      },
    );

    expect(skipped.applied).toBe(false);
    expect(skipped.skippedPermissionDenied).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(isArtifactRegistryPrerequisiteError(iamError)).toBe(true);

    const billingError = new Error(
      'PERMISSION_DENIED: This API method requires billing to be enabled. reason: BILLING_DISABLED',
    );
    expect(isArtifactRegistryPrerequisiteError(billingError)).toBe(false);
    expect(() =>
      applyArtifactRegistryCleanupPolicy(
        { project: 'athena-services', region: 'us-central1' },
        {
          bestEffort: true,
          runner: () => {
            throw billingError;
          },
        },
      ),
    ).toThrow(/BILLING_DISABLED/);
  });

  it('applies cleanup policies on every bootstrap run even when the repository already exists', () => {
    const arCalls: (readonly string[])[] = [];
    const execCalls: string[] = [];

    ensureArtifactRegistry(SAMPLE_BOOTSTRAP_CFG, {
      tryRunFn: () => 'projects/athena-services/locations/us-central1/repositories/docket',
      execFn: (cmd) => execCalls.push(cmd),
      runner: (_file, args) => {
        arCalls.push(args);
        return '';
      },
    });

    expect(execCalls).toEqual([]);
    expect(arCalls).toHaveLength(1);
    expect(arCalls[0]).toContain('set-cleanup-policies');
    expect(arCalls[0]).toContain('docket');
  });

  it('enforces the cleanup policy during production deployment', () => {
    const deployWorkflow = readFileSync(
      resolve(import.meta.dirname, '../../.github/workflows/deploy.yml'),
      'utf8',
    );
    expect(deployWorkflow).toContain('scripts/bootstrap/artifact-registry.ts --best-effort');
  });
});

describe('Secret Manager superseded version cleanup', () => {
  it('parses numeric version ids and selects only older enabled versions', () => {
    expect(parseSecretVersionId('projects/123/secrets/foo/versions/14')).toBe('14');
    expect(parseSecretVersionId('7')).toBe('7');
    expect(parseSecretVersionId('latest')).toBeNull();

    const selected = selectSupersededEnabledVersions([
      { name: 'projects/p/secrets/s/versions/1', state: 'DESTROYED' },
      { name: 'projects/p/secrets/s/versions/2', state: 'ENABLED' },
      { name: 'projects/p/secrets/s/versions/4', state: 'ENABLED' },
      { name: 'projects/p/secrets/s/versions/3', state: 'DISABLED' },
      { name: 'projects/p/secrets/s/versions/5', state: 'ENABLED' },
    ]);

    expect(selected).toEqual({
      keptVersion: '5',
      supersededVersions: ['2', '4'],
    });

    expect(
      selectSupersededEnabledVersions([
        { name: 'projects/p/secrets/s/versions/5', state: 'ENABLED' },
      ]),
    ).toEqual({
      keptVersion: '5',
      supersededVersions: [],
    });
  });

  it('destroys superseded enabled versions on pushCloudSecret updates', () => {
    const gcloudCalls: (readonly string[])[] = [];

    const destroyed = pushCloudSecret({
      env: 'production',
      target: { repo: 'TheHypertextStudio/athena-web', project: 'athena-services' },
      varName: 'RESEND_API_KEY',
      value: 're_new_key_value',
      tryRunFn: () => 'projects/athena-services/secrets/docket-resend-api-key',
      writeSecretFn: (_args, input) => {
        expect(input).toBe('re_new_key_value');
        return 'projects/athena-services/secrets/docket-resend-api-key/versions/4';
      },
      ensureAccessFn: () => undefined,
      runner: (_file, args) => {
        gcloudCalls.push(args);
        if (args.includes('list')) {
          return JSON.stringify([
            {
              name: 'projects/athena-services/secrets/docket-resend-api-key/versions/2',
              state: 'ENABLED',
            },
            {
              name: 'projects/athena-services/secrets/docket-resend-api-key/versions/3',
              state: 'ENABLED',
            },
            {
              name: 'projects/athena-services/secrets/docket-resend-api-key/versions/4',
              state: 'ENABLED',
            },
          ]);
        }
        return '';
      },
    });

    expect(destroyed).toEqual(['2', '3']);
    expect(gcloudCalls.some((args) => args.includes('destroy') && args.includes('2'))).toBe(true);
    expect(gcloudCalls.some((args) => args.includes('destroy') && args.includes('3'))).toBe(true);
    expect(gcloudCalls.some((args) => args.includes('destroy') && args.includes('4'))).toBe(false);
  });

  it('supports dry-run previews without destroying versions and wires staging rotation cleanup', () => {
    const calls: (readonly string[])[] = [];
    const preview = destroySupersededSecretVersions({
      project: 'athena-services',
      secretName: 'docket-cron-secret',
      dryRun: true,
      runner: (_file, args) => {
        calls.push(args);
        return JSON.stringify([
          { name: 'projects/p/secrets/docket-cron-secret/versions/1', state: 'ENABLED' },
          { name: 'projects/p/secrets/docket-cron-secret/versions/2', state: 'ENABLED' },
        ]);
      },
    });

    expect(preview.keptVersion).toBe('2');
    expect(preview.plannedDestroyVersions).toEqual(['1']);
    expect(preview.destroyedVersions).toEqual([]);
    expect(calls).toHaveLength(1);

    const stagingHygiene = readFileSync(
      resolve(import.meta.dirname, '../../scripts/lattice-staging-hygiene.ts'),
      'utf8',
    );
    expect(stagingHygiene).toContain('destroySupersededSecretVersions');
  });
});

describe('gcp-cost-hygiene script', () => {
  it('parses CLI options with safe defaults', () => {
    expect(parseGcpCostHygieneArgs([], {})).toEqual({
      project: 'athena-services',
      region: 'us-central1',
      service: 'docket-api',
      repository: 'docket',
      dryRun: false,
    });

    expect(
      parseGcpCostHygieneArgs(['--', '--dry-run', '--project=custom-proj', '--region', 'us-east1']),
    ).toEqual({
      project: 'custom-proj',
      region: 'us-east1',
      service: 'docket-api',
      repository: 'docket',
      dryRun: true,
    });
  });

  it('converges Artifact Registry, Secret Manager, and Cloud Run min-instances=0 idempotently', () => {
    const calls: (readonly string[])[] = [];
    const report = runGcpCostHygiene({
      project: 'athena-services',
      region: 'us-central1',
      service: 'docket-api',
      repository: 'docket',
      dryRun: false,
      runner: (_file, args) => {
        calls.push(args);
        if (args[0] === 'secrets' && args[1] === 'list') {
          return 'docket-cron-secret\ndocket-auth-secret\n';
        }
        if (args[0] === 'secrets' && args[1] === 'versions' && args[2] === 'list') {
          const secret = args[3];
          if (secret === 'docket-cron-secret') {
            return JSON.stringify([
              { name: 'projects/p/secrets/docket-cron-secret/versions/1', state: 'ENABLED' },
              { name: 'projects/p/secrets/docket-cron-secret/versions/2', state: 'ENABLED' },
            ]);
          }
          return JSON.stringify([
            { name: 'projects/p/secrets/docket-auth-secret/versions/1', state: 'ENABLED' },
          ]);
        }
        if (args[0] === 'run' && args[2] === 'describe') {
          return JSON.stringify({
            spec: {
              template: { metadata: { annotations: { 'autoscaling.knative.dev/minScale': '1' } } },
            },
          });
        }
        return '';
      },
    });

    expect(report.hasFailures).toBe(false);
    expect(report.hasBillingBlocked).toBe(false);
    expect(report.artifactRegistry.status).toBe('applied');
    expect(report.secretManager.status).toBe('applied');
    expect(report.secretManager.versionsDestroyed).toBe(1);
    expect(report.cloudRun.status).toBe('applied');
    expect(calls.some((args) => args.includes('set-cleanup-policies'))).toBe(true);
    expect(calls.some((args) => args.includes('--min-instances=0'))).toBe(true);
  });

  it('reports BILLING_DISABLED cleanly and prints the recovery command', () => {
    const billingErr = new Error(
      'PERMISSION_DENIED: This API method requires billing to be enabled. reason: BILLING_DISABLED',
    );
    expect(isBillingDisabledError(billingErr)).toBe(true);

    const report = runGcpCostHygiene({
      project: 'athena-services',
      region: 'us-central1',
      service: 'docket-api',
      repository: 'docket',
      dryRun: false,
      runner: () => {
        throw billingErr;
      },
    });

    expect(report.hasBillingBlocked).toBe(true);
    expect(report.hasFailures).toBe(false);
    expect(report.artifactRegistry.status).toBe('blocked_billing_disabled');
    expect(report.secretManager.status).toBe('blocked_billing_disabled');
    expect(report.cloudRun.status).toBe('blocked_billing_disabled');

    const summary = formatGcpCostHygieneSummary(report);
    expect(summary).toContain('Blocked by BILLING_DISABLED on athena-services');
    expect(summary).toContain(
      'pnpm gcp:cost-hygiene -- --project=athena-services --region=us-central1',
    );
  });
});
