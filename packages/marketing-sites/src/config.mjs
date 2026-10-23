import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
/** Accept only absolute web destinations, with no embedded credentials. @param {string} value @returns {string} */
export function webUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Site destinations must use HTTP or HTTPS without credentials.');
  return url.href;
}
/** Refuse a public build containing private preview addresses. @param {string[]} urls */
export function assertPublicUrls(urls) {
  for (const value of urls) {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost')
    )
      throw new Error('Public site builds require HTTPS destinations without loopback hosts.');
  }
}
/** Create a separate static build with explicit destinations.
 * @param {'athena' | 'docket'} product
 * @param {() => import('vite').PluginOption[]} [previewPlugins] Native hosting plugins used only for hosted preview builds.
 */
export function marketingConfig(product, previewPlugins = () => []) {
  return defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    const site = webUrl(
      env['VITE_SITE_URL'] ?? `http://localhost:${product === 'athena' ? 4173 : 4174}/`,
    );
    const sibling = webUrl(
      env['VITE_SIBLING_URL'] ?? `http://localhost:${product === 'athena' ? 4174 : 4173}/`,
    );
    const app = webUrl(env['VITE_APP_URL'] ?? 'https://clearthedocket.com/sign-up');
    if (mode === 'public') {
      assertPublicUrls([site, sibling, app]);
      if (new URL(site).origin === new URL(app).origin)
        throw new Error('The marketing site must not send its primary action back to itself.');
    }
    return {
      appType: 'mpa',
      server: { host: '127.0.0.1', port: product === 'athena' ? 4173 : 4174, strictPort: true },
      preview: { host: '127.0.0.1', port: product === 'athena' ? 4173 : 4174, strictPort: true },
      build: {
        outDir: 'dist',
        emptyOutDir: true,
        rolldownOptions: { input: { main: 'index.html', missing: '404.html' } },
      },
      plugins: [
        ...(mode === 'preview' ? previewPlugins() : []),
        {
          name: 'marketing-destinations',
          configurePreviewServer(server) {
            server.middlewares.use((request, response, next) => {
              const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
              const file = resolve(process.cwd(), 'dist', '.' + pathname);
              if (pathname === '/' || existsSync(file)) {
                next();
                return;
              }
              response.statusCode = 404;
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.end(readFileSync(resolve(process.cwd(), 'dist/404.html')));
            });
          },
          transformIndexHtml(html) {
            const source =
              mode !== 'public' && !html.includes('name="robots"')
                ? html.replace(
                    '<head>',
                    '<head>\n    <meta name="robots" content="noindex,nofollow" />',
                  )
                : html;
            return source
              .replaceAll('__SITE_URL__', site)
              .replaceAll('__SIBLING_URL__', sibling)
              .replaceAll('__APP_URL__', app);
          },
        },
      ],
    };
  });
}
