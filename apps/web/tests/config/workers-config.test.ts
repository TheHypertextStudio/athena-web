import { readFileSync } from 'node:fs';
import { imageConfigDefault } from 'next/dist/shared/lib/image-config';
import { openNextConfiguration } from '../../../../scripts/open-next-worker';
import cloudflareConfig from '../../hosting/cloudflare.config';
import { deployments } from '../../hosting/deployments';
import { workerHostRedirect } from '../../worker-gateway';
import { readWorkerRuntimeConfig } from '../../worker-runtime-config';

import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Workers provider configuration', () => {
  it('redirects the legacy Athena alias directly to the configured canonical app', () => {
    const config = readWorkerRuntimeConfig({
      STUDIO_DEPLOYMENT_ENV: 'production',
      WEB_URL: 'https://clearthedocket.com',
      API_URL: 'https://api.clearthedocket.com',
      PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
      BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
      BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
    });
    const response = workerHostRedirect(
      new URL(
        'https://athena.hypertext.studio/api/auth/callback/github?code=fixture&state=fixture',
      ),
      config,
    );

    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe(
      'https://clearthedocket.com/api/auth/callback/github?code=fixture&state=fixture',
    );
  });

  it('preserves the existing exact www alias redirect without capturing other hosts', () => {
    const config = readWorkerRuntimeConfig({
      STUDIO_DEPLOYMENT_ENV: 'production',
      WEB_URL: 'https://clearthedocket.com',
      API_URL: 'https://api.clearthedocket.com',
      PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
      BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
      BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
    });
    const response = workerHostRedirect(
      new URL('https://www.clearthedocket.com/sign-in?callbackURL=%2Ftoday'),
      config,
    );
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe(
      'https://clearthedocket.com/sign-in?callbackURL=%2Ftoday',
    );
    expect(response?.headers.get('x-content-type-options')).toBe('nosniff');
    for (const host of [
      'clearthedocket.com',
      'api.clearthedocket.com',
      'briefs.clearthedocket.com',
      'www.briefs.clearthedocket.com',
      'www.customer.example',
    ]) {
      expect(workerHostRedirect(new URL(`https://${host}/sign-in`), config)).toBeUndefined();
    }
    expect(
      workerHostRedirect(
        new URL('http://www.clearthedocket.com/docs?from=www'),
        config,
      )?.headers.get('location'),
    ).toBe('https://clearthedocket.com/docs?from=www');
  });

  it('preserves the old application redirect without capturing canonical or recovery hosts', () => {
    const values = {
      STUDIO_DEPLOYMENT_ENV: 'production',
      WEB_URL: 'https://clearthedocket.com',
      API_URL: 'https://api.clearthedocket.com',
      PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
      BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
      BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
    };
    const config = readWorkerRuntimeConfig(values);
    const alias = new URL('https://docket.hypertext.studio/sign-in?callbackURL=%2Ftoday');
    const response = workerHostRedirect(alias, config);
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe(
      'https://clearthedocket.com/sign-in?callbackURL=%2Ftoday',
    );
    expect(response?.headers.get('x-content-type-options')).toBe('nosniff');
    expect(
      workerHostRedirect(
        new URL('https://hypertext.studio/.well-known/apple-app-site-association'),
        config,
      ),
    ).toBeUndefined();
    expect(
      workerHostRedirect(
        alias,
        readWorkerRuntimeConfig({
          ...values,
          WEB_URL: 'https://docket.hypertext.studio',
          BETTER_AUTH_PASSKEY_RP_ID: 'docket.hypertext.studio',
        }),
      ),
    ).toBeUndefined();
    expect(
      workerHostRedirect(
        alias,
        readWorkerRuntimeConfig({ ...values, BETTER_AUTH_PASSKEY_RP_ID: 'hypertext.studio' }),
      ),
    ).toBeUndefined();
    expect(
      workerHostRedirect(
        alias,
        readWorkerRuntimeConfig({
          STUDIO_DEPLOYMENT_ENV: 'staging',
          WEB_URL: 'https://docket-staging.hypertext.studio',
          API_URL: 'https://api-staging.clearthedocket.com',
          BETTER_AUTH_PASSKEY_RP_ID: 'docket-staging.hypertext.studio',
        }),
      ),
    ).toBeUndefined();
    const stagingConfig = readWorkerRuntimeConfig(deployments.staging.vars);
    const stagingAlias = workerHostRedirect(
      new URL('https://docket-staging.hypertext.studio/today?x=1'),
      stagingConfig,
    );
    expect(stagingAlias?.status).toBe(308);
    expect(stagingAlias?.headers.get('location')).toBe(
      'https://app-staging.clearthedocket.com/today?x=1',
    );
    expect(
      workerHostRedirect(new URL('https://app-staging.clearthedocket.com/today'), stagingConfig),
    ).toBeUndefined();
  });

  it('runs the source Worker in front of the OpenNext assets', () => {
    const { worker } = cloudflareConfig({ mode: 'production', isPreview: false });
    expect(worker).toMatchObject({
      entrypoint: '../worker.ts',
      assets: { runWorkerFirst: true },
      workersDev: false,
      previewUrls: false,
      env: { ASSETS: { type: 'assets' }, IMAGES: { type: 'images' } },
    });
  });

  it('keeps every hosted Worker off private networks', () => {
    const flags = (mode: string) =>
      cloudflareConfig({ mode, isPreview: false }).worker.compatibilityFlags;
    for (const mode of ['development', 'staging', 'production']) {
      expect(flags(mode)).toEqual(['nodejs_compat', 'global_fetch_strictly_public']);
    }
    expect(flags('acceptance')).toEqual(['nodejs_compat']);
  });

  it('enforces the Publishing production guard outside Vercel', async () => {
    vi.stubEnv('API_URL', 'https://api.example.test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.test');
    vi.stubEnv('STUDIO_DEPLOYMENT_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_BRIEF_HOST', '');
    vi.resetModules();
    await expect(import('../../next.config')).rejects.toThrow('NEXT_PUBLIC_BRIEF_HOST is required');
  });

  it('keeps the native image TTL aligned with the product preservation shim', () => {
    expect(imageConfigDefault.minimumCacheTTL).toBe(14_400);
    expect(readFileSync('worker.ts', 'utf8')).toContain('public, max-age=14400, must-revalidate');
  });

  it.each(['candidate', 'staging', 'production'])('gives %s its own Worker and cache', (name) => {
    const mode = name === 'candidate' ? 'development' : name;
    const { worker } = cloudflareConfig({ mode, isPreview: false });
    expect(worker.name).toBe(`docket-web-${name}`);
    expect(worker.env).toMatchObject({
      NEXT_INC_CACHE_R2_BUCKET: { type: 'r2', name: `docket-web-${name}-cache` },
      WORKER_SELF_REFERENCE: { type: 'worker', worker: `docket-web-${name}` },
    });
  });

  it('declares a complete production runtime', () => {
    expect(deployments.production.vars).toEqual({
      STUDIO_DEPLOYMENT_ENV: 'production',
      WEB_URL: 'https://app.clearthedocket.com',
      API_URL: 'https://api.clearthedocket.com',
      MARKETING_SITE_URL: 'https://clearthedocket.com',
      PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
      BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
      BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
      DOCS_MINTLIFY_ORIGIN: 'https://docket.mintlify.dev',
    });
    expect(readWorkerRuntimeConfig(deployments.production.vars)).toMatchObject({
      apiOrigin: 'https://api.clearthedocket.com',
      appOrigin: 'https://app.clearthedocket.com',
      briefHostname: 'briefs.clearthedocket.com',
      legacyRpHostname: 'hypertext.studio',
      local: false,
    });
  });

  it('refuses a mistyped deployment', () => {
    expect(() => cloudflareConfig({ mode: 'prodcution', isPreview: false })).toThrow('--mode');
  });

  it('tells OpenNext what the Worker configuration says', () => {
    const { worker } = cloudflareConfig({ mode: 'staging', isPreview: false });
    expect(openNextConfiguration(worker)).toEqual({
      name: 'docket-web-staging',
      compatibility_date: '2026-10-10',
      compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
      assets: { run_worker_first: true },
      vars: deployments.staging.vars,
      r2_buckets: [
        { binding: 'NEXT_INC_CACHE_R2_BUCKET', bucket_name: 'docket-web-staging-cache' },
      ],
      services: [{ binding: 'WORKER_SELF_REFERENCE', service: 'docket-web-staging' }],
    });
  });

  it('excludes browser-only viewer packages from the server webpack bundle only', async () => {
    vi.stubEnv('API_URL', 'https://api.example.test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.test');
    vi.stubEnv('STUDIO_DEPLOYMENT_ENV', 'development');
    vi.resetModules();
    const { default: nextConfig } = await import('../../next.config');
    expect(typeof nextConfig.webpack).toBe('function');

    const baseAlias = { '@/lib': '/src/lib' };
    const serverConfig = nextConfig.webpack?.({ resolve: { alias: { ...baseAlias } } }, {
      isServer: true,
    } as Parameters<NonNullable<typeof nextConfig.webpack>>[1]) as {
      resolve?: { alias?: Record<string, unknown> };
    };
    expect(serverConfig.resolve?.alias).toEqual({
      ...baseAlias,
      mermaid: false,
      'maplibre-gl': false,
      'pdfjs-dist': false,
    });

    const clientInput = { resolve: { alias: { ...baseAlias } } };
    const clientConfig = nextConfig.webpack?.(clientInput, { isServer: false } as Parameters<
      NonNullable<typeof nextConfig.webpack>
    >[1]) as { resolve?: { alias?: Record<string, unknown> } };
    expect(clientConfig.resolve?.alias).toEqual(baseAlias);
  });
});
