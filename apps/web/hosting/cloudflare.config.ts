import { bindings, defineConfig } from 'cf/config';

import { selectDeployment } from './deployments.ts';

/** The web app's Worker: OpenNext's build of the Next.js app, wrapped by `worker.ts`. */
export default defineConfig(({ mode }) => {
  const { name, cacheBucket, domains, vars } = selectDeployment(mode);
  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name,
      entrypoint: '../worker.ts',
      compatibilityDate: '2026-10-10',
      compatibilityFlags: [
        'nodejs_compat',
        // Only the acceptance run may fetch from this machine; every other Worker reaches public addresses only.
        ...(mode === 'acceptance' ? [] : ['global_fetch_strictly_public']),
      ],
      workersDev: false,
      previewUrls: false,
      ...(domains ? { domains: [...domains] } : {}),
      observability: { enabled: true, headSamplingRate: 1 },
      // The Worker runs before assets, so an asset must answer only at its exact path, as in Next.
      assets: { htmlHandling: 'none', runWorkerFirst: true },
      env: {
        ...Object.fromEntries(
          Object.entries(vars).flatMap(([key, value]) =>
            value ? [[key, bindings.text(value)]] : [],
          ),
        ),
        ASSETS: bindings.assets(),
        IMAGES: bindings.images({}),
        // OpenNext looks these up by name to store rendered pages and refresh them.
        NEXT_INC_CACHE_R2_BUCKET: bindings.r2({ name: cacheBucket }),
        WORKER_SELF_REFERENCE: bindings.worker({ worker: name }),
      },
    },
  };
});
