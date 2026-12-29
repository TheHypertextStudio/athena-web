/**
 * Extract the links an author wrote in a Markdown field, in document order.
 *
 * @remarks
 * Pure and lexer-based on purpose. A regex over the raw string is the obvious implementation and
 * it is wrong: it matches inside fenced code blocks and inline code spans, so a document *about*
 * Markdown would grow phantom mentions that no one can delete because they are not really there.
 *
 * The lexer is `marked`, pinned to the major `@tiptap/markdown` uses, so the server extracts
 * exactly what the editor serialized. If the two ever disagree about what a link is, a mention
 * silently fails to reach the Resources tab — a bug with no error and no stack trace.
 */
import { Lexer, type Token, type Tokens } from 'marked';

import { snippetOf } from '@docket/mail';
import {
  EXCERPT_SKIP_TOKEN_TYPES,
  type TextualToken,
  childTokensOf,
  decodeEditorEntities,
  documentFigurePlainText,
  documentMediaPlainText,
  isLineBreakHtml,
  parseDocumentFigureHtml,
  parseDocumentMediaHtml,
} from '@docket/markdown-tree';

/** One link found in a Markdown field. */
export interface MarkdownLink {
  /** Visible link text, with Markdown emphasis flattened away. */
  readonly label: string;
  /** The link target exactly as authored. */
  readonly href: string;
  /** The link's title slot, when it has one; this is where a mention marker rides. */
  readonly title: string | undefined;
  /** Ordinal in document order, starting at zero. */
  readonly position: number;
}

/**
 * Walk a token tree, collecting links and refusing to descend into code.
 *
 * @param tokens - Tokens to walk.
 * @param out - Accumulator, appended in document order.
 */
function collectLinks(tokens: readonly Token[], out: MarkdownLink[]): void {
  for (const token of tokens) {
    // `code` is a fenced or indented block; `codespan` is inline backticks. Neither contains
    // links a reader could click, so neither contains mentions.
    if (token.type === 'code' || token.type === 'codespan') continue;
    if (collectLinkToken(token, out)) continue;
    collectLinks(childTokensOf(token), out);
  }
}

/** Collect one token when it represents a semantic figure source or Markdown link. */
function collectLinkToken(token: Token, out: MarkdownLink[]): boolean {
  if (token.type === 'html') {
    collectFigureSourceLink(token.raw, out);
    return true;
  }
  if (token.type !== 'link') return false;

  const link = token as Tokens.Link;
  out.push({
    label: flattenText(link.tokens, link.text),
    href: link.href,
    title: normalizeLinkTitle(link.title),
    position: out.length,
  });
  // Deliberately no descent: a link nested inside a link is not expressible in Markdown,
  // and descending would double-count the label's own tokens.
  return true;
}

/** Add a Library source link for a codec-owned figure when it has one. */
function collectFigureSourceLink(raw: string, out: MarkdownLink[]): void {
  const figure = parseDocumentFigureHtml(raw);
  if (!figure?.sourceUrl) return;

  const label = [figure.creditText, figure.caption, figure.alt].find(
    (candidate) => candidate !== undefined && candidate !== '',
  );
  out.push({
    label: label ?? 'Image source',
    href: figure.sourceUrl,
    title: undefined,
    position: out.length,
  });
}

/** Collapse every lexer representation of a missing link title to `undefined`. */
function normalizeLinkTitle(title: string | null | undefined): string | undefined {
  return title === null || title === undefined || title === '' ? undefined : title;
}

/** Reduce a link's inline tokens to plain text, so `[**Q3** plan]` yields `Q3 plan`. */
function flattenText(tokens: readonly Token[], fallback: string): string {
  if (tokens.length === 0) return fallback;
  let text = '';
  for (const token of tokens) {
    const candidate: TextualToken = token;
    const children = candidate.tokens;
    if (children && children.length > 0 && candidate.type !== 'codespan') {
      text += flattenText(children, candidate.text ?? '');
    } else {
      text += candidate.text ?? '';
    }
  }
  return text === '' ? fallback : text;
}

/**
 * Find every link in a Markdown string, in document order.
 *
 * @param markdown - The stored Markdown field, which may be empty.
 * @returns The links, each carrying its ordinal position.
 *
 * @example
 * ```typescript
 * extractMarkdownLinks('See [the plan](https://x "docket:v1:external").');
 * // [{ label: 'the plan', href: 'https://x', title: 'docket:v1:external', position: 0 }]
 * ```
 */
export function extractMarkdownLinks(markdown: string): readonly MarkdownLink[] {
  if (markdown.trim() === '') return [];
  const out: MarkdownLink[] = [];
  collectLinks(new Lexer().lex(markdown), out);
  return out;
}

/**
 * Walk a token tree, reducing it to the plain words a reader would see, in document order.
 *
 * @remarks
 * Generalizes {@link flattenText}'s "prefer parsed children over raw source" rule to every block
 * shape the lexer produces, not just a link label: `childTokensOf` (`@docket/markdown-tree`) already
 * knows how to reach into a list's items or a table's cells, so a token with no children of its own
 * is the only case that contributes its own `text` — which is exactly the recursive-descent-then-leaf
 * shape a heading, a paragraph, a nested list, and a blockquote all share. `EXCERPT_SKIP_TOKEN_TYPES`
 * is the same shared package's canonical answer to "which token types aren't real prose" — the
 * client's `ExcerptMarkdown` (`apps/web/src/components/mentions/excerpt-markdown.tsx`) reads the
 * identical constant, so the two can no longer silently disagree the way they once did.
 *
 * `budget` bounds the walk itself, not just the final output: once enough text has been collected,
 * later sibling blocks are never visited or joined at all. A multi-section Initiative description
 * only needs its opening sections lexed-and-walked to produce a 280-character excerpt, not every
 * section all the way to the end — the budget is what keeps that true. It's deliberately generous
 * versus the eventual `maxLength` (the caller still truncates at a word boundary afterward), since
 * cutting a block off at exactly the display limit would leave `snippetOf` no slack to break on a
 * word rather than mid-token.
 *
 * @returns `true` once `budget.charsRemaining` has been exhausted, so a recursive caller knows to
 *   stop visiting further siblings too, rather than only stopping its own loop.
 */
function collectPlainText(
  tokens: readonly Token[],
  out: string[],
  budget: { charsRemaining: number },
): boolean {
  for (const token of tokens) {
    if (budget.charsRemaining <= 0) return true;
    if (collectPlainTextToken(token, out, budget)) return true;
  }
  return false;
}

/**
 * Token types that end a run of words. Everything inside one of these is joined with nothing, so a
 * link, an emphasis, or an escape mid-sentence does not grow a space around itself ("See roster ."),
 * and a space goes only where one block ends and the next begins.
 */
const BLOCK_TOKEN_TYPES: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'list',
  'list_item',
  'blockquote',
]);

/** Reduce one token to visible plain text and report whether it exhausted the walk budget. */
function collectPlainTextToken(
  token: Token,
  out: string[],
  budget: { charsRemaining: number },
): boolean {
  // A hard break, as Markdown or as `<br>`, separates words the way a block boundary does.
  if (token.type === 'br' || (token.type === 'html' && isLineBreakHtml(token.raw))) {
    out.push(' ');
    return false;
  }
  if (token.type === 'html') {
    const figure = parseDocumentFigureHtml(token.raw);
    if (figure) {
      const exhausted = appendPlainText(documentFigurePlainText(figure), out, budget);
      out.push(' ');
      return exhausted;
    }
    const media = parseDocumentMediaHtml(token.raw);
    if (!media) return false;
    const exhausted = appendPlainText(documentMediaPlainText(media), out, budget);
    out.push(' ');
    return exhausted;
  }
  if (EXCERPT_SKIP_TOKEN_TYPES.has(token.type)) return false;

  const children = childTokensOf(token);
  if (children.length > 0) {
    const exhausted = collectPlainText(children, out, budget);
    if (BLOCK_TOKEN_TYPES.has(token.type)) out.push(' ');
    return exhausted;
  }
  return appendPlainText(leafText(token), out, budget);
}

/** A leaf's visible text: prose runs decode the editor's entities, code is written unencoded. */
function leafText(token: Token): string {
  const candidate: TextualToken = token;
  if (typeof candidate.text !== 'string') return '';
  return token.type === 'text' ? decodeEditorEntities(candidate.text) : candidate.text;
}

/** Append one visible text fragment and charge it, plus a separator's worth, to the budget. */
function appendPlainText(text: string, out: string[], budget: { charsRemaining: number }): boolean {
  if (text === '') return false;
  out.push(text);
  budget.charsRemaining -= text.length + 1;
  return budget.charsRemaining <= 0;
}

/**
 * Reduce a Markdown field to a flat, plain-text excerpt — for anywhere a preview shows a snippet
 * of prose rather than rendering it, so `# Executive Summary` reads as "Executive Summary" instead
 * of a literal hash the reader has to mentally discard.
 *
 * @remarks
 * Truncation is delegated to `snippetOf` (`@docket/mail`) rather than re-implemented here, so this
 * excerpt and a mail-preview excerpt collapse whitespace and truncate the same way, tuned once in
 * one place. Like `snippetOf`, this prefers a word boundary but is not guaranteed to find one: a
 * source whose first `maxLength` characters contain no whitespace at all (a long pasted URL, for
 * instance) still falls back to a hard cut — there is no word boundary to break on in that case,
 * only a shorter or longer wrong place to cut.
 *
 * @param markdown - The stored Markdown field, which may be empty.
 * @param maxLength - Longest excerpt to return, in characters. Defaults to 280, matching the
 *   product's own authored-summary length convention.
 * @returns Plain text with headings, emphasis, and links flattened to words, the editor's entities
 *   decoded, blocks joined by a single space, and — only when the source exceeds `maxLength` —
 *   truncated with a trailing ellipsis.
 *
 * @example
 * ```typescript
 * markdownToPlainText('# Executive Summary\n\nWe are going to *ship* it.');
 * // 'Executive Summary We are going to ship it.'
 * ```
 */
export function markdownToPlainText(markdown: string, maxLength = 280): string {
  if (markdown.trim() === '') return '';
  const parts: string[] = [];
  // Headroom beyond `maxLength`, not the limit itself: `snippetOf` needs slack past the display
  // length to find a real word boundary to break on, rather than being handed a string already
  // cut exactly at the limit.
  collectPlainText(new Lexer().lex(markdown), parts, { charsRemaining: maxLength * 2 });
  return snippetOf(parts.join(''), maxLength) ?? '';
}
