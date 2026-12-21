import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sitemap from '@astrojs/sitemap';
import type { AstroIntegration, AstroUserConfig } from 'astro';
import { defineConfig } from 'astro/config';
import { build as viteBuild } from 'vite';
import { assertPublicUrls, resolveAndroidPlayStoreUrl, webUrl } from './config.ts';

/** Marketing site product identifier supported by the shared Astro config builder. */
export type MarketingProduct = 'athena' | 'docket';

/** Resolved URLs and mode flags injected into a marketing site build. */
export interface MarketingSiteEnv {
  product: MarketingProduct;
  mode: string;
  isPublic: boolean;
  isPreview: boolean;
  siteUrl: string;
  siblingUrl: string;
  appUrl: string;
  apiUrl: string;
  androidPlayStoreUrl: string;
}

interface CloudflareConfigFactoryResult {
  accountId: string;
  worker: Record<string, unknown>;
}

const SHARED_ASSETS_DIR = fileURLToPath(new URL('../assets', import.meta.url));
const MIME_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
};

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

/** Read `.env.<mode>` values prefixed with `VITE_` without adding a dotenv dependency. */
function loadModeEnv(cwd: string, mode: string): Record<string, string> {
  const loaded: Record<string, string> = {};
  const candidates = ['.env', `.env.${mode}`, '.env.local', `.env.${mode}.local`];
  for (const filename of candidates) {
    const filePath = resolve(cwd, filename);
    if (!existsSync(filePath)) continue;
    const raw = readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2');
      if (key.startsWith('VITE_')) loaded[key] = val;
    }
  }
  for (const [key, val] of Object.entries(process.env)) {
    if (key.startsWith('VITE_') && typeof val === 'string') loaded[key] = val;
  }
  return loaded;
}

/** Copy files from `sourceDir` into `targetDir` without overwriting product-specific overrides. */
function copySharedAssets(sourceDir: string, targetDir: string): void {
  if (!existsSync(sourceDir)) return;
  cpSync(sourceDir, targetDir, { recursive: true, force: false });
}

/** Bundle a Cloudflare Worker entrypoint into `.cloudflare/output/v0/workers/default/bundle/index.mjs`. */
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

/** Generate Cloudflare Build Output Spec v0 from `cloudflare.config.ts` for `cf deploy --prebuilt`. */
async function emitCloudflareOutput(
  cwd: string,
  distDir: string,
  mode: 'preview' | 'public',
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
  const outRoot = resolve(cwd, '.cloudflare/output/v0');
  const workerDir = join(outRoot, 'workers/default');
  const assetsDir = join(workerDir, 'assets');
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(
    join(outRoot, 'config.json'),
    JSON.stringify({
      accountId: resolved.accountId,
      buildContext: {
        isPreview: mode === 'preview',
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

/** Create a shared static Astro 7 config for Hypertext Studio marketing sites. */
export function marketingAstroConfig(product: MarketingProduct): AstroUserConfig {
  const cwd = process.cwd();
  const mode = resolveSiteMode();
  const isPublic = mode === 'public' || mode === 'production';
  const isPreview = mode === 'preview';
  const env = loadModeEnv(cwd, mode);
  const port = product === 'athena' ? 4173 : 4174;
  const site = webUrl(env['VITE_SITE_URL'] ?? `http://127.0.0.1:${port}/`);
  const siteUrl = site.endsWith('/') ? site : `${site}/`;
  const sibling = webUrl(
    env['VITE_SIBLING_URL'] ?? `http://127.0.0.1:${product === 'athena' ? 4174 : 4173}/`,
  );
  const siblingUrl = sibling.endsWith('/') ? sibling : `${sibling}/`;
  const appUrl = webUrl(env['VITE_APP_URL'] ?? 'https://clearthedocket.com/open');
  const apiUrl = webUrl(env['VITE_API_URL'] ?? 'https://api.clearthedocket.com').replace(
    /\/+$/,
    '',
  );
  const androidPlayStoreUrl = resolveAndroidPlayStoreUrl(env['VITE_ANDROID_PLAY_STORE_URL']);

  if (isPublic) {
    assertPublicUrls([siteUrl, siblingUrl, appUrl, apiUrl]);
    if (new URL(siteUrl).origin === new URL(appUrl).origin) {
      throw new Error('The marketing site must not send its primary action back to itself.');
    }
  }

  const siteEnv: MarketingSiteEnv = {
    product,
    mode,
    isPublic,
    isPreview,
    siteUrl,
    siblingUrl,
    appUrl,
    apiUrl,
    androidPlayStoreUrl,
  };

  const virtualModuleId = 'virtual:marketing-env';
  const resolvedVirtualId = `\0${virtualModuleId}`;

  const marketingOutputIntegration: AstroIntegration = {
    name: 'hypertext-marketing-output',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
          if (pathname.includes('..')) {
            next();
            return;
          }
          const localCandidate = resolve(cwd, 'public', `.${pathname}`);
          if (existsSync(localCandidate)) {
            next();
            return;
          }
          const sharedCandidate = resolve(SHARED_ASSETS_DIR, `.${pathname}`);
          if (sharedCandidate.startsWith(SHARED_ASSETS_DIR) && existsSync(sharedCandidate)) {
            const type = MIME_TYPES[extname(sharedCandidate)] ?? 'application/octet-stream';
            res.setHeader('Content-Type', type);
            res.end(readFileSync(sharedCandidate));
            return;
          }
          next();
        });
      },
      'astro:build:done': async ({ dir }) => {
        const distDir = fileURLToPath(dir);
        copySharedAssets(SHARED_ASSETS_DIR, distDir);
        writeFileSync(
          resolve(distDir, 'robots.txt'),
          isPublic ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n',
        );
        if (isPreview || isPublic) {
          await emitCloudflareOutput(cwd, distDir, isPublic ? 'public' : 'preview');
        }
      },
    },
  };

  return defineConfig({
    site: siteUrl,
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
    integrations: [
      ...(isPublic
        ? [
            sitemap({
              filter: (page) => !page.includes('/404'),
            }),
          ]
        : []),
      marketingOutputIntegration,
    ],
    vite: {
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
    },
    server: { host: '127.0.0.1', port },
  });
}
