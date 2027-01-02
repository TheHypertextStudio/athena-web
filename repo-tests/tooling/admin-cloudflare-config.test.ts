import { describe, expect, it } from 'vitest';

import cloudflareConfig from '../../apps/admin/hosting/cloudflare.config';

describe('Admin Cloudflare Worker configuration', () => {
  it('defaults to the local candidate Worker without hosted domains', () => {
    const resolved = cloudflareConfig({ mode: undefined, isPreview: false });

    expect(resolved.worker.name).toBe('docket-admin-candidate');
    expect(resolved.worker.domains).toEqual([]);
    expect(resolved.worker.env).not.toHaveProperty('API_URL');
  });

  it('isolates staging admin Worker, domain, and API URL', () => {
    const resolved = cloudflareConfig({ mode: 'staging', isPreview: false });

    expect(resolved.worker.name).toBe('docket-admin-staging');
    expect(resolved.worker.domains).toEqual(['admin-staging.clearthedocket.com']);
    expect(resolved.worker.env).toMatchObject({
      STUDIO_DEPLOYMENT_ENV: { type: 'text', value: 'staging' },
      API_URL: { type: 'text', value: 'https://api-staging.clearthedocket.com' },
      NEXT_PUBLIC_APP_URL: { type: 'text', value: 'https://admin-staging.clearthedocket.com' },
      WORKER_SELF_REFERENCE: { type: 'worker', worker: 'docket-admin-staging' },
    });
  });

  it('preserves production admin Worker settings', () => {
    const resolved = cloudflareConfig({ mode: 'production', isPreview: false });

    expect(resolved.worker.name).toBe('docket-admin-production');
    expect(resolved.worker.domains).toEqual(['admin.clearthedocket.com']);
    expect(resolved.worker.env).toMatchObject({
      STUDIO_DEPLOYMENT_ENV: { type: 'text', value: 'production' },
      API_URL: { type: 'text', value: 'https://api.clearthedocket.com' },
      NEXT_PUBLIC_APP_URL: { type: 'text', value: 'https://admin.clearthedocket.com' },
      WORKER_SELF_REFERENCE: { type: 'worker', worker: 'docket-admin-production' },
    });
  });

  it('rejects unknown deployment modes', () => {
    expect(() => cloudflareConfig({ mode: 'preview', isPreview: false })).toThrow('--mode');
  });
});
