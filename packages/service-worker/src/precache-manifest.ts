/**
 * The list of build assets the service worker precaches, and the budget that keeps it honest.
 *
 * @remarks
 * **`routing.ts` used to argue this file should not exist**, and the argument was that Next's
 * content-hashed URLs make a cache-first strategy self-healing without a build-time manifest. That
 * is true about *correctness* and false about *coverage*: a chunk that has never been fetched is not
 * in the cache, which is exactly why a route nobody visited cannot render offline. Cache-first
 * cannot fix that, because there is nothing to be first about.
 *
 * The governing rule is **precache anything that will not take a surprising amount of space on the
 * device**, so this is a measured budget rather than a curated list of routes. The deliberate
 * runtime-only exceptions are MapLibre, the entity glyph catalogs, and the Material Symbol font.
 * They support optional, network-dependent controls. Paying for them on every offline install
 * creates no usable offline capability. The budget exists to catch any other release where the
 * application stops fitting as a whole.
 *
 * When the budget is exceeded the build **fails**, printing the largest assets. It does not silently
 * drop them: a precache that quietly shrinks is a feature that quietly stops working, and the person
 * it stops working for is offline and cannot be told.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The ceiling on precached bytes, uncompressed.
 *
 * @remarks
 * Thirty-six megabytes is the product ceiling after the 2026-12-29 Slack, Office viewer, editor
 * media, and Public Brief additions pushed the trimmed offline precache to 32.48 MiB (up from
 * 31.8 MiB on `bbe2ae923` and 23.95 MiB on 2026-09-08). Optional runtime-only bundles — MapLibre,
 * the generated entity glyph catalogs, the Material Symbol font, the PDF.js worker and runtime, and
 * Mermaid diagram chunks — stay excluded from the offline install so they do not consume budget.
 * Uncompressed is the honest upper bound on what the device stores, and "space on the user's
 * device" is the thing being bounded — not what crosses the wire.
 *
 * Raising this is a decision, not a formality: it means every install and every release costs the
 * new figure, on whatever connection the person happens to be on.
 */
export const PRECACHE_BUDGET_BYTES = 36 * 1024 * 1024;

/** One asset the worker will precache. */
export interface PrecacheAsset {
  /** The URL the browser will request. */
  readonly url: string;
  /** Its size on disk, uncompressed. */
  readonly bytes: number;
}

/** Return whether JavaScript contains one of the generated entity glyph datasets. */
function isEntityGlyphCatalogSource(source: string): boolean {
  return (
    (source.includes('grinning face') && source.includes('thumbs up')) ||
    source.includes('"groups":[{"key":"smileys-emotion"') ||
    (source.includes('groups:') && source.includes('key:"smileys-emotion"')) ||
    source.includes('"2049":"exclamation_question_mark"') ||
    (source.includes('"10k","10mp"') && source.includes('rocket_launch'))
  );
}

/** Return whether an emitted asset only supports the optional MapLibre map control. */
function isMapLibreRuntimeAsset(relativePath: string, source: string): boolean {
  if (relativePath.startsWith('media/maplibre-gl') && /\.(mjs|css)$/.test(relativePath)) {
    return true;
  }
  return (
    relativePath.endsWith('.js') &&
    source.includes('MapLibreMap') &&
    source.includes('MapLibreEvent')
  );
}

/** Return whether an emitted asset only supports the lazy-loaded PDF.js viewer. */
function isPdfViewerRuntimeAsset(relativePath: string, source: string): boolean {
  if (relativePath.startsWith('media/pdf.worker') && relativePath.endsWith('.mjs')) {
    return true;
  }
  if (!relativePath.endsWith('.js')) {
    return false;
  }
  if (source.includes('PDFDocumentProxy')) {
    return true;
  }
  if (source.includes('pdfjs-dist') && !source.includes('GlobalWorkerOptions')) {
    return true;
  }
  return (
    source.includes('PDFWorker') && (source.includes('pdfjsLib') || source.includes('getDocument'))
  );
}

const MERMAID_RUNTIME_MARKERS: readonly string[] = [
  'mermaidAPI',
  'getDiagramFromText',
  'flowchart-v2',
  'flowchart-elk',
  'stateDiagram-v2',
  'sequenceDiagram',
  'classDiagram',
  'erDiagram',
  'ganttDiagram',
  'gitGraph',
  'quadrantChart',
  'xychart',
  'sankeyDiagram',
  'architecture-beta',
  'packet-beta',
  'radar-beta',
  'treemap-beta',
  'c4Diagram',
  'block-beta',
  'zenuml',
  'drawEdgeLabels',
  'dagre-d3',
  'cytoscape',
  'chevrotain',
  'KaTeX',
  'getStylesFromArray',
  'setDiagramTitle',
  'mermaid_config',
  'clusterBkg',
  'actorBkg',
  'signalColor',
  'taskBkgColor',
  'gitBranchLabel',
  'pieTitleTextColor',
  'cScale0',
  'cScaleLabel0',
  'accDescrValue',
  'isC4Beta',
];

const MERMAID_PAIRED_MARKERS: readonly (readonly [string, string])[] = [
  ['notch-pent', 'framed-rectangle'],
  ['NO_AST_ID', 'AstIds'],
  ['maxWork;grid=', '"DOWN"'],
  ['FlowParser', 'FlowLexer'],
  ['ampEntities', 'sequenceMetrics'],
  ['ampEntities', 'syncTo'],
  ['maxSourceLength', 'DEFAULT_SCHEMES'],
  ['"syncTo"', 'recovering()'],
  ['checkImageUrl', 'securityLevel'],
  ['NEO_GIT_DARK_MODE', 'NO_PALETTES'],
];

const MERMAID_USE_MAX_WIDTH_CONTEXT: readonly string[] = [
  'diagram',
  'mermaid',
  'themeVariables',
  'securityLevel',
  'padding',
];

/** Return whether JavaScript belongs solely to the lazy-loaded Mermaid diagram engine. */
function isMermaidRuntimeSource(source: string): boolean {
  // Never drop Docket's own editor or MermaidBlock host chunks.
  if (source.includes('docket-mermaid-') || source.includes('ProseMirror')) {
    return false;
  }
  if (MERMAID_RUNTIME_MARKERS.some((marker) => source.includes(marker))) {
    return true;
  }
  if (
    MERMAID_PAIRED_MARKERS.some(
      ([first, second]) => source.includes(first) && source.includes(second),
    )
  ) {
    return true;
  }
  if (source.includes('layoutInputs') && source.includes('lnode') && source.includes('ledge')) {
    return true;
  }
  const lowered = source.toLowerCase();
  return (
    source.includes('useMaxWidth') &&
    MERMAID_USE_MAX_WIDTH_CONTEXT.some((ctx) => lowered.includes(ctx) || source.includes(ctx))
  );
}

/** Return whether an emitted asset only supports a network-dependent optional control. */
function isRuntimeOnlyAsset(path: string, relativePath: string): boolean {
  if (
    relativePath.startsWith('media/material-symbols-rounded.') &&
    relativePath.endsWith('.woff2')
  ) {
    return true;
  }
  const isJs = relativePath.endsWith('.js');
  const source = isJs ? readFileSync(path, 'utf8') : '';
  return (
    isMapLibreRuntimeAsset(relativePath, source) ||
    isPdfViewerRuntimeAsset(relativePath, source) ||
    (isJs && (isEntityGlyphCatalogSource(source) || isMermaidRuntimeSource(source)))
  );
}

/**
 * Every offline-useful emitted static asset, as URLs the worker can fetch.
 *
 * @remarks
 * The whole of `.next/static` rather than a manifest walk from the route table's module. Both would
 * work, but the directory is the thing that is actually true: it is what the server will serve, it
 * needs no knowledge of which bundler emitted what, and it cannot fall out of step with a manifest
 * format that changes between Next releases. It also sweeps in the core fonts and stylesheets,
 * without which a route that "renders" offline renders unstyled in a fallback face. MapLibre's
 * runtime modules, the generated entity glyph datasets, and the Material Symbol font are excluded
 * because the optional controls they support cannot save a mutation offline.
 *
 * @param staticDir - Absolute path of `.next/static`.
 * @returns The assets, sorted by URL so the generated worker is byte-stable across builds.
 */
export function collectPrecacheAssets(staticDir: string): readonly PrecacheAsset[] {
  const assets: PrecacheAsset[] = [];

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const relativePath = relative(staticDir, path).split('\\').join('/');
      if (isRuntimeOnlyAsset(path, relativePath)) {
        continue;
      }
      assets.push({
        url: `/_next/static/${relativePath}`,
        bytes: statSync(path).size,
      });
    }
  };

  walk(staticDir);
  return assets.sort((a, b) => (a.url < b.url ? -1 : 1));
}

/** Total bytes across a set of assets. */
export function totalBytes(assets: readonly PrecacheAsset[]): number {
  return assets.reduce((sum, asset) => sum + asset.bytes, 0);
}

/**
 * Refuse to build a worker whose precache is larger than the budget.
 *
 * @param assets - The assets that would be precached.
 * @param budget - The ceiling, in bytes.
 * @throws {Error} When the total exceeds the budget, naming the ten largest assets.
 */
export function assertWithinBudget(
  assets: readonly PrecacheAsset[],
  budget: number = PRECACHE_BUDGET_BYTES,
): void {
  const total = totalBytes(assets);
  if (total <= budget) {
    return;
  }

  const worst = [...assets]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10)
    .map((asset) => `  ${formatBytes(asset.bytes).padStart(9)}  ${asset.url}`)
    .join('\n');

  throw new Error(
    `The service worker would precache ${formatBytes(total)}, over the ${formatBytes(budget)} budget.\n` +
      `Every install and every release pays this, on whatever connection the person is on.\n` +
      `Either cut what got large or raise PRECACHE_BUDGET_BYTES deliberately.\n\nLargest assets:\n${worst}\n`,
  );
}

/**
 * Bytes, rendered the way a person reads them.
 *
 * @remarks
 * Binary units, deliberately not the decimal `formatBytes` in `@docket/ui`. This renders one number
 * only — the precache total measured against `PRECACHE_BUDGET_BYTES`, which is `36 * 1024 * 1024`
 * because a browser's storage quota is binary. Rendering that budget in decimal units would print a
 * figure that disagrees with the constant it is being compared to. This is also a build-time
 * diagnostic in a package that has no UI dependency and should not grow one.
 *
 * @param bytes - The size in bytes.
 * @returns the size with its unit.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
