import { bindings, defineConfig } from 'cf/config';

/** Worker + static site configuration for preview (`--mode preview`) and production (`--mode public` / `--mode production`). */
export default defineConfig(({ mode }) => {
  if (mode !== 'preview' && mode !== 'public' && mode !== 'production') {
    throw new Error('Use --mode preview, --mode public, or --mode production.');
  }
  const isPreview = mode === 'preview';
  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name: isPreview ? 'docket-site-preview' : 'docket-site',
      compatibilityDate: '2026-10-23',
      entrypoint: 'src/worker.ts',
      workersDev: isPreview,
      previewUrls: false,
      ...(isPreview ? {} : { domains: ['clearthedocket.com', 'www.clearthedocket.com'] }),
      assets: {
        notFoundHandling: '404-page',
        runWorkerFirst: [
          '/',
          '/api/exp',
          '/oauth/callback/native/android',
          '/.well-known/lattice-client.json',
          '/privacy',
          '/terms',
          '/legal/*',
          '/docs',
          '/docs/*',
          '/sign-in',
          '/sign-up',
          '/billing',
          '/billing/*',
        ],
      },
      env: {
        ASSETS: bindings.assets(),
        APP_URL: bindings.text('https://app.clearthedocket.com'),
        ...(isPreview ? {} : { CANONICAL_HOST: bindings.text('clearthedocket.com') }),
        EXP_ANALYTICS: bindings.analyticsEngineDataset({
          name: isPreview ? 'docket_site_preview_experiments' : 'docket_site_experiments',
        }),
      },
    },
  };
});
