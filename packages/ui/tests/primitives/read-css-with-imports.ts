/**
 * Recursive CSS file reader that resolves local relative `@import` directives.
 *
 * Keeps stylesheet contract tests working across split CSS partials by returning the resolved
 * CSS source in exact import order.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const LOCAL_IMPORT_PATTERN = /^\s*@import\s+['"](\.[^'"]+)['"]\s*;\s*$/gm;

/**
 * Read a CSS file and recursively inline local relative `@import` directives.
 *
 * @param filePath - Absolute path to the entry CSS file.
 * @param visited - Canonical paths already expanded to prevent cycles and duplicate reads.
 * @returns Combined CSS source with local `@import` lines replaced by their target file contents.
 */
export function readCssWithImports(filePath: string, visited = new Set<string>()): string {
  const canonicalPath = resolve(filePath);
  if (visited.has(canonicalPath)) {
    return '';
  }
  visited.add(canonicalPath);

  const css = readFileSync(canonicalPath, 'utf8');
  return css.replace(LOCAL_IMPORT_PATTERN, (_match, specifier: string) => {
    const importedPath = resolve(dirname(canonicalPath), specifier);
    return readCssWithImports(importedPath, visited);
  });
}
