import { defineConfig } from 'cf/config';

/** Static site Worker configuration for preview, staging, and production (`--mode public` / `--mode production`). */
export default defineConfig(({ mode }) => {
  if (mode !== 'preview' && mode !== 'staging' && mode !== 'public' && mode !== 'production') {
    throw new Error('Use --mode preview, --mode staging, --mode public, or --mode production.');
  }
  const isPreview = mode === 'preview';
  const isStaging = mode === 'staging';
  const name = isPreview
    ? 'athena-site-preview'
    : isStaging
      ? 'athena-site-staging'
      : 'athena-site';
  const domains = isPreview
    ? {}
    : isStaging
      ? { domains: ['athena-staging.clearthedocket.com'] }
      : { domains: ['athena.clearthedocket.com'] };

  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name,
      compatibilityDate: '2026-10-23',
      workersDev: isPreview,
      previewUrls: false,
      ...domains,
      assets: { notFoundHandling: '404-page' },
    },
  };
});
