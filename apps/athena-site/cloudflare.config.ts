import { defineConfig } from 'cf/config';

/** Isolated static preview; this configuration declares no production domains or bindings. */
export default defineConfig(({ mode }) => {
  if (mode !== 'preview') throw new Error('Use --mode preview for this website deployment.');
  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name: 'athena-site-preview',
      compatibilityDate: '2026-10-23',
      workersDev: true,
      previewUrls: false,
      assets: { notFoundHandling: '404-page' },
    },
  };
});
