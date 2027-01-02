import {
  createMarketingExperimentWorker,
  type WorkerEnv,
  type WorkerExecutionContext,
} from '@docket/marketing-sites/experiments-worker';
import { appRedirectStatus } from './data/app-routes.ts';
import { HERO_TITLE_EXPERIMENT } from './data/experiments.ts';

interface DocketWorkerEnv extends WorkerEnv {
  readonly APP_URL?: string;
  readonly CANONICAL_HOST?: string;
}

const ANDROID_OAUTH_FALLBACK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta name="robots" content="noindex,nofollow" />
    <title>Return to your app</title>
    <style>
      :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1.5rem; }
      main { max-width: 28rem; }
      h1 { font-size: 1.375rem; line-height: 1.3; margin: 0 0 0.75rem; }
      p { font-size: 0.95rem; line-height: 1.55; margin: 0; opacity: 0.8; }
    </style>
  </head>
  <body>
    <main>
      <h1>Return to your app</h1>
      <p>Your device did not reopen the app automatically. Switch back to the app on your device to finish connecting to Docket, or start the connection again if it timed out.</p>
    </main>
  </body>
</html>
`;

const experimentWorker = createMarketingExperimentWorker({
  experiments: [HERO_TITLE_EXPERIMENT],
});

export default {
  async fetch(
    request: Request,
    env: DocketWorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    if (env.CANONICAL_HOST && url.hostname === `www.${env.CANONICAL_HOST}`) {
      return new Response(null, {
        status: 308,
        headers: {
          Location: `https://${env.CANONICAL_HOST}${url.pathname}${url.search}`,
        },
      });
    }

    if (url.pathname === '/oauth/callback/native/android') {
      return new Response(ANDROID_OAUTH_FALLBACK_HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'X-Frame-Options': 'DENY',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const appStatus = appRedirectStatus(url.pathname);
    if (env.APP_URL && appStatus !== null) {
      const appOrigin = env.APP_URL.replace(/\/+$/, '');
      return new Response(null, {
        status: appStatus,
        headers: {
          Location: `${appOrigin}${url.pathname}${url.search}`,
        },
      });
    }

    const response = await experimentWorker.fetch(request, env, ctx);
    const isNonProductionHost =
      url.hostname.endsWith('.workers.dev') ||
      url.hostname.startsWith('staging.') ||
      env.CANONICAL_HOST === 'staging.clearthedocket.com';
    if (isNonProductionHost) {
      const headers = new Headers(response.headers);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  },
};
