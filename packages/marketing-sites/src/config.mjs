import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
/** Default Android application identifier for Docket Play validation. */
export const DEFAULT_ANDROID_PACKAGE_ID = 'studio.hypertext.apps.docket';

/**
 * Validate an optional Google Play listing or open-testing track URL.
 * Rejects empty strings, non-HTTPS schemes, credentials, ports, or mismatched app IDs.
 * @param {string | undefined} candidate
 * @param {string} [packageId]
 * @returns {string}
 */
export function resolveAndroidPlayStoreUrl(candidate, packageId = DEFAULT_ANDROID_PACKAGE_ID) {
  const value = candidate?.trim() ?? '';
  if (!value) return '';
  try {
    const url = new URL(value);
    const isTrustedOrigin =
      url.protocol === 'https:' &&
      url.hostname === 'play.google.com' &&
      url.port === '' &&
      url.username === '' &&
      url.password === '';
    const isListing =
      url.pathname === '/store/apps/details' && url.searchParams.get('id') === packageId;
    const isTestingTrack = url.pathname === `/apps/testing/${packageId}`;
    return isTrustedOrigin && (isListing || isTestingTrack) ? value : '';
  } catch {
    return '';
  }
}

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
/** Collapse indentation outside `<pre>` and script/style blocks to keep built HTML compact. @param {string} html @returns {string} */
function compactHtml(html) {
  return html
    .split(/(<pre\b[\s\S]*?<\/pre>)/gi)
    .map((chunk, index) =>
      index % 2 === 1
        ? chunk
        : chunk.replace(/>\s*\r?\n\s*</g, '><').replace(/\r?\n[ \t]{2,}/g, ' '),
    )
    .join('');
}

const OPTIONAL_ENTRYPOINTS = {
  download: 'download/index.html',
  developers: 'developers/index.html',
  pricing: 'pricing/index.html',
};

/** Resolve HTML entrypoints present in the active site directory. @returns {Record<string, string>} */
function resolveEntrypoints(cwd = process.cwd()) {
  /** @type {Record<string, string>} */
  const input = { main: 'index.html', missing: '404.html' };
  for (const [name, relativePath] of Object.entries(OPTIONAL_ENTRYPOINTS)) {
    if (existsSync(resolve(cwd, relativePath))) input[name] = relativePath;
  }
  return input;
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
    const siteRoot = site.endsWith('/') ? site : `${site}/`;
    const sibling = webUrl(
      env['VITE_SIBLING_URL'] ?? `http://localhost:${product === 'athena' ? 4174 : 4173}/`,
    );
    const siblingRoot = sibling.endsWith('/') ? sibling : `${sibling}/`;
    const app = webUrl(env['VITE_APP_URL'] ?? 'https://clearthedocket.com/open');
    const api = webUrl(env['VITE_API_URL'] ?? 'https://api.clearthedocket.com').replace(/\/+$/, '');
    const androidPlayStoreUrl = resolveAndroidPlayStoreUrl(env['VITE_ANDROID_PLAY_STORE_URL']);
    if (mode === 'public') {
      assertPublicUrls([siteRoot, siblingRoot, app, api]);
      if (new URL(siteRoot).origin === new URL(app).origin)
        throw new Error('The marketing site must not send its primary action back to itself.');
    }
    return {
      appType: 'mpa',
      server: { host: '127.0.0.1', port: product === 'athena' ? 4173 : 4174, strictPort: true },
      preview: { host: '127.0.0.1', port: product === 'athena' ? 4173 : 4174, strictPort: true },
      build: {
        outDir: 'dist',
        emptyOutDir: true,
        rolldownOptions: { input: resolveEntrypoints() },
      },
      plugins: [
        ...(mode === 'preview' || mode === 'public' || mode === 'production'
          ? previewPlugins()
          : []),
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
          generateBundle() {
            this.emitFile({
              type: 'asset',
              fileName: 'robots.txt',
              source:
                mode === 'public' ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n',
            });
          },
          transformIndexHtml(html) {
            const withRobots =
              mode !== 'public' && !html.includes('name="robots"')
                ? html.replace(
                    '<head>',
                    '<head>\n    <meta name="robots" content="noindex,nofollow" />',
                  )
                : html;
            const playBlockPattern =
              /[ \t]*<!-- PLAY_BETA_CTA_START -->[\s\S]*?<!-- PLAY_BETA_CTA_END -->[ \t]*\r?\n?/g;
            const withPlayCta = androidPlayStoreUrl
              ? withRobots
                  .replaceAll('<!-- PLAY_BETA_CTA_START -->', '')
                  .replaceAll('<!-- PLAY_BETA_CTA_END -->', '')
              : withRobots.replace(playBlockPattern, '');
            return compactHtml(
              withPlayCta
                .replaceAll('__SITE_URL__', siteRoot)
                .replaceAll('__SIBLING_URL__', siblingRoot)
                .replaceAll('__APP_URL__', app)
                .replaceAll('__API_URL__', api)
                .replaceAll('__ANDROID_PLAY_STORE_URL__', androidPlayStoreUrl),
            );
          },
        },
      ],
    };
  });
}
