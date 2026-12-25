import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORKSPACE_ROOT } from '../workspace';
import {
  deployableRuntimeViolations,
  type DomainRuntimeEntry,
  supportsDeployableRuntime,
} from './domain-export-runtimes';

interface Registry {
  readonly domains: readonly DomainRuntimeEntry[];
}

const registry = JSON.parse(
  readFileSync(resolve(WORKSPACE_ROOT, 'domains/registry.json'), 'utf8'),
) as Registry;

describe('per-export domain runtimes', () => {
  it('shares only the Billing plan catalog with the web app', () => {
    const billing = registry.domains.find(({ id }) => id === 'billing');
    if (!billing) throw new Error('The billing domain is missing from the registry.');

    expect(supportsDeployableRuntime(billing, '@docket/billing/catalog', 'web')).toBe(true);
    for (const runtime of ['admin', 'runner', 'desktop']) {
      expect(supportsDeployableRuntime(billing, '@docket/billing/catalog', runtime)).toBe(false);
    }
    const serverOnly = billing.publicExports.filter((name) => name !== './catalog');
    for (const name of [...serverOnly, './catalog/private', '.']) {
      const specifier = `@docket/billing${name.slice(1)}`;
      expect(supportsDeployableRuntime(billing, specifier, 'web')).toBe(false);
      expect(supportsDeployableRuntime(billing, specifier, 'api')).toBe(true);
    }
  });

  it('keeps the shared Billing plan catalog free of imports', () => {
    const catalog = readFileSync(resolve(WORKSPACE_ROOT, 'domains/billing/src/catalog.ts'), 'utf8');

    expect(catalog).not.toMatch(/^\s*(?:import\b|export\b[^;]*\bfrom\s*['"])|\bimport\(/mu);
  });

  it('rejects runtimes that are unknown, repeated or on an undeclared export', () => {
    expect(
      deployableRuntimeViolations({
        additionalExportRuntimes: { './contract': ['api', 'tablet'], './missing': ['web'] },
        id: 'fixture',
        packageName: '@docket/fixture',
        publicExports: ['./contract'],
        supportedDeployableRuntimes: ['api', 'api', 'phone'],
      }),
    ).toEqual([
      'domains/registry.json entry fixture has unknown runtime phone',
      'domains/registry.json entry fixture duplicates runtime api',
      'domains/registry.json entry fixture export ./contract has unknown runtime tablet',
      'domains/registry.json entry fixture export ./contract repeats domain runtime api',
      'domains/registry.json entry fixture adds runtimes to undeclared export ./missing',
    ]);
  });
});
