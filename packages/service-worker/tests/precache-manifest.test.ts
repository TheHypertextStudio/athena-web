import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertWithinBudget,
  collectPrecacheAssets,
  formatBytes,
  PRECACHE_BUDGET_BYTES,
  totalBytes,
} from '../src/precache-manifest';

/**
 * The precache manifest decides how much of a person's device Docket takes, and whether a route
 * they never opened works offline. Both are worth a test.
 */

/** A throwaway `.next/static` with the given files, sized by content length. */
function fakeStatic(files: Readonly<Record<string, number | string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'docket-precache-'));
  for (const [path, bytes] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, typeof bytes === 'number' ? 'x'.repeat(bytes) : bytes);
  }
  return root;
}

describe('collectPrecacheAssets', () => {
  it('turns every emitted file into the URL the browser will ask for', () => {
    const root = fakeStatic({ 'chunks/main.js': 10, 'media/font.woff2': 20 });

    expect(collectPrecacheAssets(root)).toEqual([
      { url: '/_next/static/chunks/main.js', bytes: 10 },
      { url: '/_next/static/media/font.woff2', bytes: 20 },
    ]);
  });

  it('descends into nested directories', () => {
    const root = fakeStatic({ 'chunks/app/(app)/today/page.js': 5 });

    expect(collectPrecacheAssets(root).map((asset) => asset.url)).toEqual([
      '/_next/static/chunks/app/(app)/today/page.js',
    ]);
  });

  it('takes stylesheets and fonts, not only scripts', () => {
    // A route that renders offline in a fallback face with no styles has not really rendered.
    const root = fakeStatic({
      'chunks/main.js': 1,
      'chunks/styles.css': 1,
      'media/plex.woff2': 1,
    });

    expect(collectPrecacheAssets(root)).toHaveLength(3);
  });

  it('leaves optional MapLibre runtime modules out of the offline install', () => {
    const root = fakeStatic({
      'chunks/settings.js': 1,
      'media/maplibre-gl.a1b2c3.mjs': 20,
      'media/maplibre-gl-shared-dev.d4e5f6.mjs': 30,
      'media/plex.woff2': 1,
    });

    expect(collectPrecacheAssets(root)).toEqual([
      { url: '/_next/static/chunks/settings.js', bytes: 1 },
      { url: '/_next/static/media/plex.woff2', bytes: 1 },
    ]);
  });

  it('leaves lazy entity glyph catalogs out without dropping ordinary chunks', () => {
    const root = fakeStatic({
      'chunks/app.js': 'const label = "rocket_launch";',
      'chunks/emoji-compact.js': '"grinning face"; "thumbs up";',
      'chunks/emoji-groups.js': '"groups":[{"key":"smileys-emotion"',
      'chunks/emoji-groups-minified.js': 'groups:[{key:"smileys-emotion"',
      'chunks/emoji-shortcodes.js': '"2049":"exclamation_question_mark"',
      'chunks/material-symbols.js': '"10k","10mp"; "rocket_launch";',
    });

    expect(collectPrecacheAssets(root).map((asset) => asset.url)).toEqual([
      '/_next/static/chunks/app.js',
    ]);
  });

  it('leaves the optional Material Symbol font out of the offline install', () => {
    const root = fakeStatic({
      'media/plex.woff2': 1,
      'media/material-symbols-rounded.a1b2c3.woff2': 20,
    });

    expect(collectPrecacheAssets(root)).toEqual([
      { url: '/_next/static/media/plex.woff2', bytes: 1 },
    ]);
  });

  it('leaves optional MapLibre CSS/JS, PDF.js, and Mermaid runtime chunks out of the offline install', () => {
    const root = fakeStatic({
      'chunks/app.js': 'export const app = true;',
      'chunks/mermaid-host.js': 'const id = "docket-mermaid-1"; const cfg = { useMaxWidth: true };',
      'chunks/editor-host.js': 'const p = "ProseMirror"; const s = "mermaidAPI";',
      'chunks/pdf-host.js': 'import "pdfjs-dist"; pdfjs.GlobalWorkerOptions.workerSrc = "";',
      'chunks/maplibre.js': 'class MapLibreMap {} class MapLibreEvent {}',
      'chunks/pdfjs-runtime.js': 'export class PDFDocumentProxy {}',
      'chunks/pdfjs-worker-helper.js': 'export const x = "PDFWorker"; pdfjsLib.getDocument();',
      'chunks/mermaid-core.js': 'export const mermaidAPI = {};',
      'chunks/mermaid-diagram.js': 'const opt = { useMaxWidth: true, themeVariables: {} };',
      'chunks/mermaid-ast.js': 'const AstIds = {}; const NO_AST_ID = "";',
      'media/maplibre-gl.abc123.css': '.maplibregl-map {}',
      'media/pdf.worker.min.abc123.mjs': '/* pdf worker */',
      'media/plex.woff2': 1,
    });

    expect(collectPrecacheAssets(root).map((asset) => asset.url)).toEqual([
      '/_next/static/chunks/app.js',
      '/_next/static/chunks/editor-host.js',
      '/_next/static/chunks/mermaid-host.js',
      '/_next/static/chunks/pdf-host.js',
      '/_next/static/media/plex.woff2',
    ]);
  });

  it('is byte-stable across builds, so an unchanged manifest produces an unchanged worker', () => {
    const files = { 'chunks/b.js': 1, 'chunks/a.js': 1, 'media/c.woff2': 1 };

    expect(collectPrecacheAssets(fakeStatic(files))).toEqual(
      collectPrecacheAssets(fakeStatic(files)),
    );
  });
});

describe('assertWithinBudget', () => {
  it('passes a precache inside the budget', () => {
    const assets = [{ url: '/_next/static/chunks/main.js', bytes: 1_000 }];

    expect(() => {
      assertWithinBudget(assets, 2_000);
    }).not.toThrow();
  });

  it('fails the build rather than quietly dropping assets', () => {
    // A precache that silently shrinks is a feature that silently stops working, for someone who is
    // offline and cannot be told.
    const assets = [
      { url: '/_next/static/chunks/huge.js', bytes: 5_000 },
      { url: '/_next/static/chunks/small.js', bytes: 10 },
    ];

    expect(() => {
      assertWithinBudget(assets, 1_000);
    }).toThrow(/over the .* budget/);
  });

  it('names the largest assets so the failure is actionable', () => {
    const assets = [
      { url: '/_next/static/chunks/editor.js', bytes: 9_000 },
      { url: '/_next/static/chunks/tiny.js', bytes: 1 },
    ];

    expect(() => {
      assertWithinBudget(assets, 100);
    }).toThrow(/editor\.js/);
  });

  it('accepts an empty precache, which is what a development build produces', () => {
    expect(() => {
      assertWithinBudget([]);
    }).not.toThrow();
  });
});

describe('totalBytes and formatBytes', () => {
  it('sums the assets', () => {
    expect(
      totalBytes([
        { url: '/a', bytes: 3 },
        { url: '/b', bytes: 4 },
      ]),
    ).toBe(7);
  });

  it('reads the way a person reads sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('keeps headroom above the split public and authenticated application graphs', () => {
    expect(PRECACHE_BUDGET_BYTES).toBe(36 * 1024 * 1024);
  });
});
