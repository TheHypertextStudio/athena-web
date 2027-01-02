import { describe, expect, it } from 'vitest';

import cloudflareConfig, { productionVars, stagingVars } from '../../cloudflare.config';

describe('API Cloudflare Worker configuration', () => {
  it('defaults to production with isolated production resources', () => {
    const resolved = cloudflareConfig({ mode: undefined, isPreview: false });
    const explicit = cloudflareConfig({ mode: 'production', isPreview: false });

    expect(resolved.worker.name).toBe('docket-api-production');
    expect(explicit.worker.name).toBe('docket-api-production');
    expect(resolved.worker.domains).toEqual(['api.clearthedocket.com']);
    expect(resolved.containers[0]).toMatchObject({
      name: 'docket-api-production-docketapicontainer',
      maxInstances: 4,
    });
    expect(resolved.worker.env).toMatchObject({
      APP_MODE: { type: 'text', value: productionVars.APP_MODE },
      R2_BLOB_BUCKET: { type: 'text', value: 'docket-artifacts-production' },
      DOCKET_API_CONTAINER: { worker: 'docket-api-production' },
    });
  });

  it('isolates staging Worker, container, storage, hosts, and passkey RP ID from production', () => {
    const resolved = cloudflareConfig({ mode: 'staging', isPreview: false });

    expect(resolved.worker.name).toBe('docket-api-staging');
    expect(resolved.worker.domains).toEqual(['api-staging.clearthedocket.com']);
    expect(resolved.containers[0]).toMatchObject({
      name: 'docket-api-staging-docketapicontainer',
      maxInstances: 2,
    });
    expect(resolved.worker.env).toMatchObject({
      APP_MODE: { type: 'text', value: 'staging' },
      API_URL: { type: 'text', value: 'https://api-staging.clearthedocket.com' },
      WEB_URL: { type: 'text', value: 'https://app-staging.clearthedocket.com' },
      MARKETING_URL: { type: 'text', value: 'https://staging.clearthedocket.com' },
      ATHENA_SITE_URL: { type: 'text', value: 'https://athena-staging.clearthedocket.com' },
      PUBLIC_BRIEF_HOST: { type: 'text', value: 'briefs-staging.clearthedocket.com' },
      BETTER_AUTH_PASSKEY_RP_ID: { type: 'text', value: 'app-staging.clearthedocket.com' },
      R2_BLOB_BUCKET: { type: 'text', value: 'docket-artifacts-staging' },
      DOCKET_API_CONTAINER: { worker: 'docket-api-staging' },
    });
    expect(stagingVars).not.toHaveProperty('BETTER_AUTH_PASSKEY_LEGACY_RP_ID');

    const serialized = JSON.stringify(stagingVars);
    for (const productionValue of [
      'api.clearthedocket.com',
      'app.clearthedocket.com',
      'admin.clearthedocket.com',
      'docket-artifacts-production',
      'https://clearthedocket.com',
      'https://athena.clearthedocket.com',
    ]) {
      expect(serialized).not.toContain(productionValue);
    }
  });

  it('rejects unknown deployment modes', () => {
    expect(() => cloudflareConfig({ mode: 'preview', isPreview: false })).toThrow(
      'production or staging',
    );
  });
});
