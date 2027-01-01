import { bindings, defineConfig } from 'cf/config';

/** The operator console's Worker, as OpenNext builds it. Without `--mode production` it is a local one. */
export default defineConfig(({ mode = 'development' }) => {
  if (mode !== 'development' && mode !== 'production') {
    throw new Error('Select production or development with --mode.');
  }
  const production = mode === 'production';
  const name = production ? 'docket-admin-production' : 'docket-admin-candidate';
  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name,
      entrypoint: '../.open-next/worker.js',
      compatibilityDate: '2026-10-10',
      compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
      workersDev: false,
      previewUrls: false,
      observability: { enabled: true, headSamplingRate: 1 },
      // The Worker runs before assets, so an asset must answer only at its exact path, as in Next.
      assets: { htmlHandling: 'none', runWorkerFirst: true },
      domains: production ? ['admin.clearthedocket.com'] : [],
      env: {
        ...(production && {
          STUDIO_DEPLOYMENT_ENV: bindings.text('production'),
          API_URL: bindings.text('https://api.clearthedocket.com'),
          NEXT_PUBLIC_APP_URL: bindings.text('https://admin.clearthedocket.com'),
        }),
        ASSETS: bindings.assets(),
        IMAGES: bindings.images({}),
        WORKER_SELF_REFERENCE: bindings.worker({ worker: name }),
      },
    },
  };
});
