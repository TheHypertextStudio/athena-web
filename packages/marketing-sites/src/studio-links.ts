import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Canonical studio homepage URL used when linking the first body-copy mention. */
export const STUDIO_URL = 'https://hypertext.studio';

const MAIN_REGION = /<main\b[^>]*>[\s\S]*?<\/main>/i;
const EXISTING_STUDIO_LINK = /<a\b[^>]*\bhref=["']https:\/\/hypertext\.studio\/?["'][^>]*>/i;
const HTML_TOKEN = /<!--[\s\S]*?-->|<[^>]+>|[^<]+/g;
const STUDIO_MENTION = /\bHypertext Studio(?:,\s*LLC)?\b/;
const TAG_NAME = /^<\/?\s*([a-z0-9-]+)/i;

const SKIP_TAGS = new Set([
  'a',
  'button',
  'code',
  'pre',
  'script',
  'style',
  'textarea',
  'svg',
  'summary',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

/** Update nesting depth for skipped elements based on one HTML tag token. */
function updateSkipDepth(token: string, depth: number): number {
  const match = TAG_NAME.exec(token);
  const tag = match?.[1]?.toLowerCase();
  if (!tag || !SKIP_TAGS.has(tag)) return depth;
  if (token.startsWith('</')) return Math.max(0, depth - 1);
  if (token.endsWith('/>')) return depth;
  return depth + 1;
}

/** Link the first eligible mention of Hypertext Studio inside a `<main>` fragment. */
function linkFirstMentionInMain(mainHtml: string): string {
  if (EXISTING_STUDIO_LINK.test(mainHtml)) return mainHtml;
  let depth = 0;
  let linked = false;
  return mainHtml.replace(HTML_TOKEN, (token) => {
    if (token.startsWith('<!--')) return token;
    if (token.startsWith('<')) {
      depth = updateSkipDepth(token, depth);
      return token;
    }
    if (linked || depth > 0) return token;
    const next = token.replace(STUDIO_MENTION, (match) => {
      linked = true;
      return `<a href="${STUDIO_URL}">${match}</a>`;
    });
    return next;
  });
}

/**
 * Link the first mention of Hypertext Studio (or Hypertext Studio, LLC) inside `<main>`
 * to `https://hypertext.studio`, leaving later mentions and skipped elements untouched.
 */
export function linkFirstStudioMention(html: string): string {
  return html.replace(MAIN_REGION, (mainHtml) => linkFirstMentionInMain(mainHtml));
}

/** Recursively link the first Hypertext Studio mention in every built HTML file under `distDir`. */
export function linkFirstStudioMentionInDir(distDir: string): void {
  for (const entry of readdirSync(distDir)) {
    const fullPath = join(distDir, entry);
    if (statSync(fullPath).isDirectory()) {
      linkFirstStudioMentionInDir(fullPath);
      continue;
    }
    if (!entry.endsWith('.html')) continue;
    const original = readFileSync(fullPath, 'utf8');
    const updated = linkFirstStudioMention(original);
    if (updated !== original) {
      writeFileSync(fullPath, updated, 'utf8');
    }
  }
}
