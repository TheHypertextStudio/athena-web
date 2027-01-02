import { bindings, defineConfig } from 'cf/config';

/** The operator console's Worker, as OpenNext builds it. Without `--mode staging|production` it is a local one. */
export default defineConfig(({ mode = 'development' }) => {
  if (mode !== 'development' && mode !== 'staging' && mode !== 'production') {
    throw new Error('Select production, staging or development with --mode.');
  }
  const production = mode === 'production';
  const staging = mode === 'staging';
  const name = production
    ? 'docket-admin-production'
    : staging
      ? 'docket-admin-staging'
      : 'docket-admin-candidate';
  const domains = production
    ? ['admin.clearthedocket.com']
    : staging
      ? ['admin-staging.clearthedocket.com']
      : [];
  const runtimeEnv = production
    ? {
        STUDIO_DEPLOYMENT_ENV: bindings.text('production'),
        API_URL: bindings.text('https://api.clearthedocket.com'),
        NEXT_PUBLIC_APP_URL: bindings.text('https://admin.clearthedocket.com'),
      }
    : staging
      ? {
          STUDIO_DEPLOYMENT_ENV: bindings.text('staging'),
          API_URL: bindings.text('https://api-staging.clearthedocket.com'),
          NEXT_PUBLIC_APP_URL: bindings.text('https://admin-staging.clearthedocket.com'),
        }
      : {};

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
      assets: { runWorkerFirst: true },
      domains,
      env: {
        ...runtimeEnv,
        ASSETS: bindings.assets(),
        IMAGES: bindings.images({}),
        WORKER_SELF_REFERENCE: bindings.worker({ worker: name }),
      },
    },
  };
});
