/**
 * `GET /oauth/callback/native/android` — RFC 8252 Section 7.2 fallback for native Android OAuth.
 *
 * Verified App Links reopen the calling Android app directly before the browser loads this route.
 * This page renders only when the operating system does not hand the link back to the app, so it
 * loads no scripts, fetches no external assets, and never reflects query parameters such as `code`
 * or `state`.
 */
export const dynamic = 'force-dynamic';

const FALLBACK_HTML = `<!doctype html>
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

/**
 * Serve the static fallback page without caching, referrers, or framing.
 *
 * @returns An HTML response that ignores all query parameters.
 */
export function GET(): Response {
  return new Response(FALLBACK_HTML, {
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
