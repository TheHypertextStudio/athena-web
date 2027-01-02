'use client';

/**
 * `components/editor/markdown-clipboard` — the editor's half of copy and paste.
 *
 * @remarks
 * Bodies are stored as Markdown, loaded with `contentType: 'markdown'`, and saved with
 * `editor.getMarkdown()`. This extension carries that through the clipboard.
 *
 * - **Copy** fills `text/plain` with Markdown from the same `MarkdownManager` that persists the
 *   document. ProseMirror owns `text/html`.
 * - **Paste** interprets Markdown arriving as plain text.
 *
 * Mentions declare `renderMarkdown`/`parseMarkdown` ({@link ../mentions/mention-extension}), so a
 * Docket → anywhere → Docket round trip keeps its `docket:v1:` markers and comes home as live chips.
 *
 * Paste interprets plain text only when all three hold:
 *
 * - The cursor sits outside a code block.
 * - The clipboard carries no `text/html`.
 * - The text carries a Markdown construct ({@link looksLikeMarkdown}).
 *
 * @see {@link ../../lib/clipboard/write} for the non-editor clipboard path.
 */
import { Extension, type Editor, type JSONContent } from '@tiptap/core';
import { Fragment, type Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** The node name of the custom code block. */
const CODE_BLOCK_NODE = 'codeBlock';

/** Node names supplied by {@link TableKit}. */
const TABLE_NODE = 'table';
const TABLE_ROW_NODE = 'tableRow';
const TABLE_HEADER_NODE = 'tableHeader';
const TABLE_CELL_NODE = 'tableCell';

/** Uploads one pasted image and resolves the URL it became addressable at. */
export type PastedImageUploader = (file: File) => Promise<string | null>;

/** Options for {@link createMarkdownClipboardExtension}. */
export interface MarkdownClipboardOptions {
  /** Route every image-only paste through the semantic figure upload controller. */
  readonly handleImageFiles?: (files: readonly File[], position: number) => boolean;
  /** Route a pasted video, audio clip, or other file through the media upload controller. */
  readonly handleMediaFiles?: (files: readonly File[], position: number) => boolean;
}

/**
 * Whether plain text is worth parsing as Markdown.
 *
 * @remarks
 * Each pattern requires an explicit construct: a hash followed by a space at line start, a bullet
 * with content after it, a fence, a bracketed link, a pipe table.
 *
 * Exported for its own test: this predicate decides whether a paste is interpreted at all.
 *
 * @param text - The clipboard's plain-text flavor.
 * @returns `true` when the text carries at least one unambiguous Markdown construct.
 */
export function looksLikeMarkdown(text: string): boolean {
  return (
    /^#{1,6} \S/m.test(text) || // # Heading
    /^\s*[-*+] \[[ xX]\] /m.test(text) || // - [ ] task
    /^\s*[-*+] \S/m.test(text) || // - bullet
    /^\s*\d+\. \S/m.test(text) || // 1. ordered
    /^\s*> \S/m.test(text) || // > quote
    /^\s*```/m.test(text) || // fenced code
    /^\s*(?:\*\s*){3,}$|^\s*(?:-\s*){3,}$|^\s*(?:_\s*){3,}$/m.test(text) || // thematic break
    /^\s*\|.*\|\s*$/m.test(text) || // | table | row |
    /\[[^\]\n]+\]\([^)\s]+\)/.test(text) || // [text](href)
    /\*\*[^*\n]+\*\*/.test(text) || // **bold**
    /(^|\s)`[^`\n]+`/.test(text) // `code`
  );
}

/**
 * The Markdown manager the editor already persists through.
 *
 * @remarks
 * The same instance that parses the stored Markdown and serializes it back on every keystroke, so a
 * copy and a save produce identical output for custom nodes such as mentions and code blocks. The
 * Markdown extension is registered before this one.
 */
function markdownManager(editor: Editor): {
  serialize: (content: JSONContent) => string;
  parse: (markdown: string) => JSONContent;
} {
  return editor.storage.markdown.manager;
}

/**
 * Serialize a copied slice to Markdown.
 *
 * @remarks
 * Selecting a few words inside one paragraph yields a fragment of *inline* nodes. The top node type
 * accepts those only inside a paragraph, so they are wrapped here. A serialization failure falls
 * back to ProseMirror's text extraction.
 *
 * @param editor - The editor whose schema and manager to serialize through.
 * @param slice - The copied slice.
 * @returns The Markdown text for the plain clipboard flavor.
 */
export function serializeSliceToMarkdown(editor: Editor, slice: Slice): string {
  const plainText = (): string => slice.content.textBetween(0, slice.content.size, '\n\n');

  const first = slice.content.firstChild;
  if (first === null) return '';

  try {
    const { schema } = editor;
    const paragraph = schema.nodes['paragraph'];
    const content =
      first.isInline && paragraph !== undefined
        ? Fragment.from(paragraph.create(null, slice.content))
        : slice.content;
    const document = schema.topNodeType.create(null, content);
    // Block serializers pad their output with newlines. Those edges paste as stray blank lines.
    return markdownManager(editor)
      .serialize(document.toJSON() as JSONContent)
      .replace(/^\n+/, '')
      .replace(/\s+$/, '');
  } catch {
    return plainText();
  }
}

/** Whether the cursor sits inside a code block, where Markdown syntax is content. */
function inCodeBlock(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if ($from.node(depth).type.name === CODE_BLOCK_NODE) return true;
  }
  return false;
}

/**
 * Parse one rectangular delimited-text payload.
 *
 * @remarks
 * Spreadsheet clipboard data uses tabs. An explicit `text/csv` flavor uses commas. Quoted fields
 * may contain delimiters, quotes, or line breaks. Ragged rows are padded because GFM tables are
 * rectangular, while malformed quoted input is left to the browser as ordinary text.
 */
function delimitedRows(text: string, delimiter: '\t' | ','): readonly (readonly string[])[] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  let hasQuotedLineBreak = false;

  const pushField = (): void => {
    row.push(field);
    field = '';
  };
  const pushRow = (): void => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? '';
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (character === '\r' || character === '\n') hasQuotedLineBreak = true;
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === delimiter) {
        pushField();
        afterQuote = false;
      } else if (character === '\n') {
        pushRow();
        afterQuote = false;
      } else if (character !== '\r') {
        return null;
      }
      continue;
    }

    if (character === '"' && field === '') {
      quoted = true;
    } else if (character === '"') {
      return null;
    } else if (character === delimiter) {
      pushField();
    } else if (character === '\n') {
      pushRow();
    } else if (character !== '\r') {
      field += character;
    }
  }

  if (quoted || hasQuotedLineBreak) return null;
  if (field !== '' || row.length > 0 || afterQuote) pushRow();
  if (rows.length === 0) return null;

  const width = Math.max(...rows.map((cells) => cells.length));
  if (width < 2) return null;
  return rows.map((cells) => [...cells, ...Array.from({ length: width - cells.length }, () => '')]);
}

/** Build a Tiptap table from plain cells, treating its first row as the GFM header. */
function tableContent(rows: readonly (readonly string[])[]): JSONContent {
  return {
    type: TABLE_NODE,
    content: rows.map((cells, rowIndex) => ({
      type: TABLE_ROW_NODE,
      content: cells.map((cell) => ({
        type: rowIndex === 0 ? TABLE_HEADER_NODE : TABLE_CELL_NODE,
        content: [
          {
            type: 'paragraph',
            ...(cell === '' ? {} : { content: [{ type: 'text', text: cell }] }),
          },
        ],
      })),
    })),
  };
}

/**
 * Hand the files of a paste that carries no text to the upload controllers.
 *
 * @remarks
 * A screenshot, a browser's "Copy image", or a file copied from the desktop puts bytes on the
 * clipboard and no text. A rich document containing an image carries its text too, and takes the
 * HTML path with its prose intact.
 *
 * @param clipboardData - The paste event's data.
 * @param at - Where the files go.
 * @param options - The controllers for pictures and for other files.
 * @returns Whether a controller took any of them.
 */
function takePastedFiles(
  clipboardData: DataTransfer,
  at: number,
  options: MarkdownClipboardOptions,
): boolean {
  if (clipboardData.getData('text/plain').trim() !== '') return false;
  const files = Array.from(clipboardData.files);
  const images = files.filter((file) => file.type.startsWith('image/'));
  const others = files.filter((file) => !file.type.startsWith('image/'));
  const tookImages = images.length > 0 && options.handleImageFiles?.(images, at) === true;
  const tookOthers = others.length > 0 && options.handleMediaFiles?.(others, at) === true;
  return tookImages || tookOthers;
}

/**
 * Build the editor's clipboard extension.
 *
 * @param options - How to resolve the pasted-image uploader at paste time.
 * @returns A Tiptap extension supplying the copy serializer and the paste handler.
 *
 * @example
 * ```ts
 * createMarkdownClipboardExtension({ handleImageFiles: (files, at) => insert(files, at) })
 * ```
 */
export function createMarkdownClipboardExtension(
  options: MarkdownClipboardOptions,
): Extension<MarkdownClipboardOptions> {
  return Extension.create<MarkdownClipboardOptions>({
    name: 'markdownClipboard',

    addOptions() {
      return options;
    },

    addProseMirrorPlugins() {
      const { editor } = this;
      const options = this.options;

      return [
        new Plugin({
          key: new PluginKey('markdownClipboard'),
          props: {
            clipboardTextSerializer: (slice) => serializeSliceToMarkdown(editor, slice),

            handlePaste: (view: EditorView, event: ClipboardEvent): boolean => {
              const clipboardData = event.clipboardData;
              if (clipboardData === null) return false;

              // Inside a fence, Markdown syntax is content.
              if (inCodeBlock(view.state)) return false;

              if (takePastedFiles(clipboardData, view.state.selection.from, options)) {
                event.preventDefault();
                return true;
              }
              const text = clipboardData.getData('text/plain');
              if (text.includes('<figure data-docket-figure="1"')) {
                try {
                  editor.commands.insertContent(markdownManager(editor).parse(text));
                  event.preventDefault();
                  return true;
                } catch {
                  return false;
                }
              }
              // ProseMirror parses the HTML flavor against the schema.
              if (clipboardData.getData('text/html') !== '') return false;

              const explicitCsv = clipboardData.getData('text/csv');
              const delimited =
                explicitCsv !== ''
                  ? delimitedRows(explicitCsv, ',')
                  : text.includes('\t')
                    ? delimitedRows(text, '\t')
                    : null;
              if (delimited !== null && !editor.isActive(TABLE_NODE)) {
                event.preventDefault();
                editor.commands.insertContent(tableContent(delimited));
                return true;
              }
              if (text === '' || !looksLikeMarkdown(text)) return false;

              try {
                const content = markdownManager(editor).parse(text);
                editor.commands.insertContent(content);
                return true;
              } catch {
                return false;
              }
            },
          },
        }),
      ];
    },
  });
}
