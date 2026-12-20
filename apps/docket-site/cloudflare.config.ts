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
      workersDev: true,
      previewUrls: false,
      assets: {
        notFoundHandling: '404-page',
        runWorkerFirst: ['/', '/api/exp'],
      },
      env: {
        ASSETS: bindings.assets(),
        EXP_ANALYTICS: bindings.analyticsEngineDataset({
          name: isPreview ? 'docket_site_preview_experiments' : 'docket_site_experiments',
        }),
      },
    },
  };
});
