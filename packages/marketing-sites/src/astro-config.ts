import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sitemap from '@astrojs/sitemap';
import type { AstroIntegration, AstroUserConfig } from 'astro';
import { defineConfig } from 'astro/config';
import { build as viteBuild } from 'vite';
import { assertPublicUrls, resolveAndroidPlayStoreUrl, webUrl } from './config.ts';
import { MIME_TYPES } from './mime-types.ts';
import { linkFirstStudioMentionInDir } from './studio-links.ts';

/** Marketing site product identifier supported by the shared Astro config builder. */
export type MarketingProduct = 'athena' | 'docket';

/** Resolved URLs and mode flags injected into a marketing site build. */
export interface MarketingSiteEnv {
  product: MarketingProduct;
  mode: string;
  isPublic: boolean;
  isStaging: boolean;
  isPreview: boolean;
  siteUrl: string;
  siblingUrl: string;
  appUrl: string;
  apiUrl: string;
  docsUrl: string;
  androidPlayStoreUrl: string;
  /** Whether Docket marketing pages show Athena appearances. Off unless `PUBLIC_ATHENA_ENABLED=true` (or legacy `PUBLIC_ABOUT_ATHENA_ENABLED=true`). */
  athenaEnabled: boolean;
}

interface CloudflareConfigFactoryResult {
  accountId: string;
  worker: Record<string, unknown>;
}

const SHARED_ASSETS_DIR = fileURLToPath(new URL('../assets', import.meta.url));

/** Resolve build mode from `SITE_BUILD_MODE`, CLI `--mode <name>`, or default. */
function resolveSiteMode(): string {
  const envMode = process.env['SITE_BUILD_MODE']?.trim();
  if (envMode) return envMode;
  const flagIndex = process.argv.indexOf('--mode');
  if (flagIndex !== -1 && process.argv[flagIndex + 1]) return process.argv[flagIndex + 1] ?? '';
  const eqFlag = process.argv.find((arg) => arg.startsWith('--mode='));
  if (eqFlag) return eqFlag.slice('--mode='.length);
  return 'development';
}

/** Read one `KEY=value` line, or `null` for a blank line, a comment or an unprefixed key. */
function parseEnvLine(line: string): readonly [key: string, value: string] | null {
  const trimmed = line.trim();
  const eq = trimmed.indexOf('=');
  if (trimmed.startsWith('#') || eq === -1) return null;
  const key = trimmed.slice(0, eq).trim();
  if (!key.startsWith('PUBLIC_') && !key.startsWith('VITE_')) return null;
  const value = trimmed
    .slice(eq + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2');
  return [key, value];
}

/** Read `.env.<mode>` values prefixed with `PUBLIC_` or `VITE_` without adding a dotenv dependency. */
function loadFileEnv(cwd: string, mode: string): Record<string, string> {
  const loaded: Record<string, string> = {};
  const files = ['.env', `.env.${mode}`, '.env.local', `.env.${mode}.local`];
  if (mode === 'production') {
    files.splice(1, 0, '.env.public');
  }
  for (const filename of files) {
    const filePath = resolve(cwd, filename);
    if (!existsSync(filePath)) continue;
    for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const entry = parseEnvLine(line);
      if (entry) loaded[entry[0]] = entry[1];
    }
  }
  return loaded;
}

/** Return the first non-empty configured value, preferring runtime `process.env` over `.env` files. */
function pickEnv(
  fileEnv: Record<string, string | undefined>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const runtimeValue = process.env[key]?.trim();
    if (runtimeValue) return runtimeValue;
  }
  for (const key of keys) {
    const fileValue = fileEnv[key]?.trim();
    if (fileValue) return fileValue;
  }
  return undefined;
}

/** Copy files from `sourceDir` into `targetDir` without overwriting product-specific overrides. */
function copySharedAssets(sourceDir: string, targetDir: string): void {
  if (!existsSync(sourceDir)) return;
  cpSync(sourceDir, targetDir, { recursive: true, force: false });
}

/** Bundle a Cloudflare Worker entrypoint into `.cloudflare/output/v1/workers/default/bundle/index.mjs`. */
async function bundleWorkerEntrypoint(entryPath: string, bundleDir: string): Promise<void> {
  await viteBuild({
    configFile: false,
    logLevel: 'silent',
    build: {
      outDir: bundleDir,
      emptyOutDir: true,
      minify: true,
      target: 'es2022',
      lib: {
        entry: entryPath,
        formats: ['es'],
        fileName: () => 'index.mjs',
      },
      rollupOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  });
}

/** Generate Cloudflare Build Output Specification v1 from `cloudflare.config.ts` for `cf deploy --prebuilt`. */
async function emitCloudflareOutput(
  cwd: string,
  distDir: string,
  mode: 'preview' | 'staging' | 'public',
): Promise<void> {
  const cfConfigPath = resolve(cwd, 'cloudflare.config.ts');
  if (!existsSync(cfConfigPath)) return;
  const loaderScript = `import(${JSON.stringify(pathToFileURL(cfConfigPath).href)}).then((mod) => {
    if (typeof mod.default !== 'function') throw new Error('Expected default config factory');
    process.stdout.write(JSON.stringify(mod.default({ mode: ${JSON.stringify(mode)} })));
  });`;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', loaderScript], {
    cwd,
    encoding: 'utf8',
  });
  const resolved = JSON.parse(stdout) as CloudflareConfigFactoryResult;
  const outRoot = resolve(cwd, '.cloudflare/output/v1');
  const workerDir = join(outRoot, 'workers/default');
  const assetsDir = join(workerDir, 'assets');
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(
    join(outRoot, 'config.json'),
    JSON.stringify({
      settings: { accountId: resolved.accountId },
      buildContext: {
        // The preview site is a Worker of its own, not one of `cf`'s previews of another Worker.
        isPreview: false,
        mode,
      },
    }),
  );
  const workerConfig: Record<string, unknown> = { ...resolved.worker };
  const entrypoint = workerConfig['entrypoint'];
  if (typeof entrypoint === 'string') {
    delete workerConfig['entrypoint'];
    await bundleWorkerEntrypoint(resolve(cwd, entrypoint), join(workerDir, 'bundle'));
    workerConfig['manifest'] = {
      type: 'complete',
      mainModule: 'index.mjs',
      modules: { 'index.mjs': { type: 'esm' } },
    };
  }
  writeFileSync(join(workerDir, 'worker.config.json'), JSON.stringify(workerConfig));
  cpSync(distDir, assetsDir, { recursive: true });
}

const DEV_PORTS: Readonly<Record<MarketingProduct, number>> = { athena: 4173, docket: 4174 };
const DEV_APP_ORIGIN = 'http://127.0.0.1:3000';
const DEV_API_ORIGIN = 'http://127.0.0.1:4000';

/** Validate a configured site address and end it with a slash. */
function siteRoot(configured: string | undefined, fallbackPort: number): string {
  const url = webUrl(configured ?? `http://127.0.0.1:${fallbackPort}/`);
  return url.endsWith('/') ? url : `${url}/`;
}

/** Validate a configured origin or base URL without a trailing slash. */
function stripTrailingSlash(value: string): string {
  return webUrl(value).replace(/\/+$/, '');
}

/** Resolve every address a site build needs, and refuse a public build with unsafe ones. */
function resolveSiteEnv(product: MarketingProduct, cwd: string): MarketingSiteEnv {
  const mode = resolveSiteMode();
  const env = loadFileEnv(cwd, mode);
  const siblingKeys =
    product === 'docket'
      ? ['PUBLIC_ATHENA_URL', 'PUBLIC_SIBLING_URL', 'VITE_SIBLING_URL']
      : ['PUBLIC_DOCKET_URL', 'PUBLIC_SIBLING_URL', 'VITE_SIBLING_URL'];
  const rawAppUrl = pickEnv(env, ['PUBLIC_APP_URL', 'VITE_APP_URL']);
  const rawApiUrl = pickEnv(env, ['PUBLIC_API_URL', 'VITE_API_URL']);
  const rawDocsUrl = pickEnv(env, ['PUBLIC_DOCS_URL', 'VITE_DOCS_URL']);
  const appUrl = stripTrailingSlash(rawAppUrl ?? DEV_APP_ORIGIN);
  const apiUrl = stripTrailingSlash(rawApiUrl ?? DEV_API_ORIGIN);
  const docsUrl = stripTrailingSlash(rawDocsUrl ?? `${appUrl}/docs`);
  const siteEnv: MarketingSiteEnv = {
    product,
    mode,
    isPublic: mode === 'public' || mode === 'production',
    isStaging: mode === 'staging',
    isPreview: mode === 'preview',
    siteUrl: siteRoot(pickEnv(env, ['PUBLIC_SITE_URL', 'VITE_SITE_URL']), DEV_PORTS[product]),
    siblingUrl: siteRoot(
      pickEnv(env, siblingKeys),
      DEV_PORTS[product === 'athena' ? 'docket' : 'athena'],
    ),
    appUrl,
    apiUrl,
    docsUrl,
    androidPlayStoreUrl: resolveAndroidPlayStoreUrl(
      pickEnv(env, ['PUBLIC_ANDROID_PLAY_STORE_URL', 'VITE_ANDROID_PLAY_STORE_URL']),
    ),
    athenaEnabled:
      pickEnv(env, ['PUBLIC_ATHENA_ENABLED', 'PUBLIC_ABOUT_ATHENA_ENABLED']) === 'true',
  };
  if (siteEnv.isPublic || siteEnv.isStaging) {
    const { siteUrl, siblingUrl } = siteEnv;
    assertPublicUrls([siteUrl, siblingUrl, appUrl, apiUrl, docsUrl]);
    if (new URL(siteUrl).origin === new URL(appUrl).origin) {
      throw new Error('The marketing site must not send its primary action back to itself.');
    }
    if (/\/open\/?$/i.test(new URL(appUrl).pathname)) {
      throw new Error(
        'PUBLIC_APP_URL must point to the app origin rather than a legacy /open hop.',
      );
    }
  }
  return siteEnv;
}

/** Render the static `_headers` policy with the configured API origin and preview noindex header. */
function finalizeHeadersFile(distDir: string, siteEnv: MarketingSiteEnv): void {
  const headersPath = resolve(distDir, '_headers');
  if (!existsSync(headersPath)) return;
  let headers = readFileSync(headersPath, 'utf8').replaceAll('__API_URL__', siteEnv.apiUrl);
  if (!siteEnv.isPublic && !headers.includes('X-Robots-Tag:')) {
    headers = headers.replace(/^\/\*\r?\n/m, '/*\n  X-Robots-Tag: noindex, nofollow\n');
  }
  writeFileSync(headersPath, headers);
}

/** Find a shared asset for a dev server request, unless the site has its own file at that path. */
function findSharedAsset(cwd: string, requestUrl: string): string | null {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://127.0.0.1').pathname);
  if (pathname.includes('..') || existsSync(resolve(cwd, 'public', `.${pathname}`))) return null;
  const candidate = resolve(SHARED_ASSETS_DIR, `.${pathname}`);
  return candidate.startsWith(SHARED_ASSETS_DIR) && existsSync(candidate) ? candidate : null;
}

/** Serve shared assets in development, and add them and the Cloudflare output to a build. */
function marketingOutput(cwd: string, siteEnv: MarketingSiteEnv): AstroIntegration {
  const { isPublic, isStaging, isPreview } = siteEnv;
  return {
    name: 'hypertext-marketing-output',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const asset = findSharedAsset(cwd, req.url ?? '/');
          if (!asset) {
            next();
            return;
          }
          res.setHeader('Content-Type', MIME_TYPES[extname(asset)] ?? 'application/octet-stream');
          res.end(readFileSync(asset));
        });
      },
      'astro:build:done': async ({ dir }) => {
        const distDir = fileURLToPath(dir);
        copySharedAssets(SHARED_ASSETS_DIR, distDir);
        linkFirstStudioMentionInDir(distDir);
        finalizeHeadersFile(distDir, siteEnv);
        if (isPublic) {
          const sitemapChunk = resolve(distDir, 'sitemap-0.xml');
          if (existsSync(sitemapChunk)) {
            cpSync(sitemapChunk, resolve(distDir, 'sitemap.xml'));
          }
        }
        writeFileSync(
          resolve(distDir, 'robots.txt'),
          isPublic
            ? `User-agent: *\nAllow: /\nSitemap: ${siteEnv.siteUrl}sitemap.xml\n`
            : 'User-agent: *\nDisallow: /\n',
        );
        if (isPreview || isStaging || isPublic) {
          await emitCloudflareOutput(
            cwd,
            distDir,
            isPublic ? 'public' : isStaging ? 'staging' : 'preview',
          );
        }
      },
    },
  };
}

/** Expose the resolved site environment to pages as `virtual:marketing-env`. */
function marketingViteOptions(siteEnv: MarketingSiteEnv): NonNullable<AstroUserConfig['vite']> {
  const virtualModuleId = 'virtual:marketing-env';
  const resolvedVirtualId = `\0${virtualModuleId}`;
  return {
    build: {
      assetsInlineLimit: 0,
    },
    plugins: [
      {
        name: 'virtual-marketing-env',
        resolveId(id) {
          if (id === virtualModuleId) return resolvedVirtualId;
          return undefined;
        },
        load(id) {
          if (id === resolvedVirtualId) {
            return `export const siteEnv = ${JSON.stringify(siteEnv)};`;
          }
          return undefined;
        },
      },
    ],
  };
}

/** Create a shared static Astro 7 config for Hypertext Studio marketing sites. */
export function marketingAstroConfig(product: MarketingProduct): AstroUserConfig {
  const cwd = process.cwd();
  const siteEnv = resolveSiteEnv(product, cwd);
  const publicIntegrations = siteEnv.isPublic
    ? [sitemap({ filter: (page) => !page.includes('/404') })]
    : [];

  return defineConfig({
    site: siteEnv.siteUrl,
    output: 'static',
    trailingSlash: 'always',
    build: {
      format: 'directory',
      assets: 'assets',
      inlineStylesheets: 'never',
    },
    devToolbar: {
      enabled: false,
    },
    integrations: [...publicIntegrations, marketingOutput(cwd, siteEnv)],
    vite: marketingViteOptions(siteEnv),
    server: { host: '127.0.0.1', port: DEV_PORTS[product] },
  });
}
