import { bindings, defineConfig } from 'cf/config';

import { APP_REDIRECT_ROUTES } from './src/data/app-routes.ts';

/** Worker + static site configuration for preview, staging, and production (`--mode public` / `--mode production`). */
export default defineConfig(({ mode }) => {
  if (mode !== 'preview' && mode !== 'staging' && mode !== 'public' && mode !== 'production') {
    throw new Error('Use --mode preview, --mode staging, --mode public, or --mode production.');
  }
  const isPreview = mode === 'preview';
  const isStaging = mode === 'staging';
  const name = isPreview
    ? 'docket-site-preview'
    : isStaging
      ? 'docket-site-staging'
      : 'docket-site';
  const domains = isPreview
    ? {}
    : isStaging
      ? { domains: ['staging.clearthedocket.com'] }
      : { domains: ['clearthedocket.com', 'www.clearthedocket.com'] };
  const appUrl =
    isPreview || isStaging
      ? 'https://app-staging.clearthedocket.com'
      : 'https://app.clearthedocket.com';
  const canonicalHost = isStaging
    ? { CANONICAL_HOST: bindings.text('staging.clearthedocket.com') }
    : isPreview
      ? {}
      : { CANONICAL_HOST: bindings.text('clearthedocket.com') };
  const analyticsDataset = isPreview
    ? 'docket_site_preview_experiments'
    : isStaging
      ? 'docket_site_staging_experiments'
      : 'docket_site_experiments';

  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name,
      compatibilityDate: '2026-10-23',
      entrypoint: 'src/worker.ts',
      workersDev: isPreview,
      previewUrls: false,
      ...domains,
      assets: {
        notFoundHandling: '404-page',
        runWorkerFirst: ['/', '/api/exp', ...APP_REDIRECT_ROUTES],
      },
      env: {
        ASSETS: bindings.assets(),
        APP_URL: bindings.text(appUrl),
        ...canonicalHost,
        EXP_ANALYTICS: bindings.analyticsEngineDataset({
          name: analyticsDataset,
        }),
      },
    },
  };
});
