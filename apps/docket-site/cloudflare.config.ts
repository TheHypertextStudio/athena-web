import { bindings, defineConfig } from 'cf/config';

import { APP_REDIRECT_ROUTES } from './src/data/app-routes.ts';

type SiteMode = 'preview' | 'staging' | 'public' | 'production';

interface SiteTarget {
  name: string;
  workersDev: boolean;
  domains?: string[];
  appUrl: string;
  canonicalHost?: string;
  analyticsDataset: string;
}

const PRODUCTION_TARGET: SiteTarget = {
  name: 'docket-site',
  workersDev: false,
  domains: ['clearthedocket.com', 'www.clearthedocket.com'],
  appUrl: 'https://app.clearthedocket.com',
  canonicalHost: 'clearthedocket.com',
  analyticsDataset: 'docket_site_experiments',
};

const SITE_TARGETS: Record<SiteMode, SiteTarget> = {
  preview: {
    name: 'docket-site-preview',
    workersDev: true,
    appUrl: 'https://app-staging.clearthedocket.com',
    analyticsDataset: 'docket_site_preview_experiments',
  },
  staging: {
    name: 'docket-site-staging',
    workersDev: false,
    domains: ['staging.clearthedocket.com'],
    appUrl: 'https://app-staging.clearthedocket.com',
    canonicalHost: 'staging.clearthedocket.com',
    analyticsDataset: 'docket_site_staging_experiments',
  },
  public: PRODUCTION_TARGET,
  production: PRODUCTION_TARGET,
};

/** Worker + static site configuration for preview, staging, and production (`--mode public` / `--mode production`). */
export default defineConfig(({ mode }) => {
  const target = resolveTarget(mode);
  const domains = target.domains ? { domains: target.domains } : {};
  const canonicalHost = target.canonicalHost
    ? { CANONICAL_HOST: bindings.text(target.canonicalHost) }
    : {};

  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name: target.name,
      compatibilityDate: '2026-10-23',
      entrypoint: 'src/worker.ts',
      workersDev: target.workersDev,
      previewUrls: false,
      ...domains,
      assets: {
        notFoundHandling: '404-page',
        runWorkerFirst: ['/', '/api/exp', ...APP_REDIRECT_ROUTES],
      },
      env: {
        ASSETS: bindings.assets(),
        APP_URL: bindings.text(target.appUrl),
        ...canonicalHost,
        EXP_ANALYTICS: bindings.analyticsEngineDataset({
          name: target.analyticsDataset,
        }),
      },
    },
  };
});

function resolveTarget(mode: string | undefined): SiteTarget {
  if (!mode || !Object.hasOwn(SITE_TARGETS, mode)) {
    throw new Error('Use --mode preview, --mode staging, --mode public, or --mode production.');
  }
  return SITE_TARGETS[mode as SiteMode];
}
