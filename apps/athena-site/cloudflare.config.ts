import { defineConfig } from 'cf/config';

/** Static site Worker configuration for isolated preview (`--mode preview`) and production (`--mode public` / `--mode production`). */
export default defineConfig(({ mode }) => {
  if (mode !== 'preview' && mode !== 'public' && mode !== 'production') {
    throw new Error('Use --mode preview, --mode public, or --mode production.');
  }
  const isPreview = mode === 'preview';
  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name: isPreview ? 'athena-site-preview' : 'athena-site',
      compatibilityDate: '2026-10-23',
      workersDev: isPreview,
      previewUrls: false,
      ...(isPreview ? {} : { domains: ['athena.clearthedocket.com'] }),
      assets: { notFoundHandling: '404-page' },
    },
  };
});
