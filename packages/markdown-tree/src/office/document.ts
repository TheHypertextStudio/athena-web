/** Structured `.docx` Word document parser for preview rendering. */
import { strFromU8, unzipSync } from 'fflate';

import {
  DEFAULT_MAX_OFFICE_PART_BYTES,
  matchXmlElements,
  matchXmlElementsOrSelfClosing,
  readXmlAttribute,
  stripXmlTags,
} from './xml';

/** One styled inline text span inside a Word paragraph. */
export interface DocxRun {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
}

/** Heading block extracted from a `.docx` document. */
export interface DocxHeadingBlock {
  readonly kind: 'heading';
  readonly level: 1 | 2 | 3;
  readonly text: string;
}

/** Paragraph block extracted from a `.docx` document. */
export interface DocxParagraphBlock {
  readonly kind: 'paragraph';
  readonly runs: readonly DocxRun[];
}

/** List block extracted from a `.docx` document. */
export interface DocxListBlock {
  readonly kind: 'list';
  readonly ordered: boolean;
  readonly items: readonly string[];
}

/** Table block extracted from a `.docx` document. */
export interface DocxTableBlock {
  readonly kind: 'table';
  readonly rows: readonly (readonly string[])[];
}

/** Union of structured `.docx` blocks for reading-sheet rendering. */
export type DocxBlock = DocxHeadingBlock | DocxParagraphBlock | DocxListBlock | DocxTableBlock;

/** Parsed Word document structure. */
export interface ParsedDocxDocument {
  readonly blocks: readonly DocxBlock[];
}

/** Parse a `.docx` archive into headings, styled paragraphs, lists, and tables. */
export function parseDocxDocument(
  bytes: Uint8Array,
  maxPartBytes: number = DEFAULT_MAX_OFFICE_PART_BYTES,
): ParsedDocxDocument {
  const files = unzipSync(bytes, {
    filter: (file) =>
      (file.name === 'word/document.xml' || file.name === 'word/numbering.xml') &&
      file.originalSize <= maxPartBytes,
  });
  const docBytes = files['word/document.xml'];
  if (!docBytes) return { blocks: [] };
  const orderedNumIds = readOrderedNumIds(files['word/numbering.xml']);
  const body = matchXmlElements(strFromU8(docBytes), 'w:body')[0];
  if (!body) return { blocks: [] };
  return { blocks: parseBodyBlocks(body.inner, orderedNumIds) };
}

function readOrderedNumIds(bytes: Uint8Array | undefined): Set<string> {
  const ordered = new Set<string>();
  if (!bytes) return ordered;
  const xml = strFromU8(bytes);
  const abstractOrdered = new Set<string>();
  for (const abs of matchXmlElements(xml, 'w:abstractNum')) {
    const absId = readXmlAttribute(abs.openTag, 'w:abstractNumId');
    const fmt = matchXmlElementsOrSelfClosing(abs.inner, 'w:numFmt')[0];
    const fmtVal = fmt ? readXmlAttribute(fmt.openTag, 'w:val') : null;
    if (absId && fmtVal && fmtVal !== 'bullet') abstractOrdered.add(absId);
  }
  for (const num of matchXmlElements(xml, 'w:num')) {
    const numId = readXmlAttribute(num.openTag, 'w:numId');
    const ref = matchXmlElementsOrSelfClosing(num.inner, 'w:abstractNumId')[0];
    const absId = ref ? readXmlAttribute(ref.openTag, 'w:val') : null;
    if (numId && absId && abstractOrdered.has(absId)) ordered.add(numId);
  }
  return ordered;
}

interface PendingList {
  readonly ordered: boolean;
  readonly items: string[];
}

function parseBodyBlocks(bodyXml: string, orderedNumIds: ReadonlySet<string>): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  const tokenPattern = /<w:(p|tbl)(\s[^>]*)?>([\s\S]*?)<\/w:\1>/g;
  let pendingList: PendingList | null = null;
  const flushList = (): void => {
    if (!pendingList) return;
    blocks.push({ kind: 'list', ordered: pendingList.ordered, items: pendingList.items });
    pendingList = null;
  };
  let match: RegExpExecArray | null = tokenPattern.exec(bodyXml);
  while (match !== null) {
    const tag = match[1];
    const inner = match[3] ?? '';
    if (tag === 'tbl') {
      flushList();
      const rows = parseTableRows(inner);
      if (rows.length > 0) blocks.push({ kind: 'table', rows });
    } else {
      pendingList = consumeParagraph(inner, orderedNumIds, blocks, pendingList, flushList);
    }
    match = tokenPattern.exec(bodyXml);
  }
  flushList();
  return blocks;
}

function consumeParagraph(
  inner: string,
  orderedNumIds: ReadonlySet<string>,
  blocks: DocxBlock[],
  pendingList: PendingList | null,
  flushList: () => void,
): PendingList | null {
  const listInfo = readParagraphListInfo(inner, orderedNumIds);
  const runs = extractRuns(inner);
  const plain = runs
    .map((run) => run.text)
    .join('')
    .trim();
  if (plain === '') return pendingList;
  if (listInfo !== null) {
    if (pendingList?.ordered === listInfo.ordered) {
      return { ordered: pendingList.ordered, items: [...pendingList.items, plain] };
    }
    flushList();
    return { ordered: listInfo.ordered, items: [plain] };
  }
  flushList();
  const headingLevel = readHeadingLevel(inner);
  if (headingLevel !== null) {
    blocks.push({ kind: 'heading', level: headingLevel, text: plain });
  } else {
    blocks.push({ kind: 'paragraph', runs });
  }
  return null;
}

function readHeadingLevel(paragraphXml: string): 1 | 2 | 3 | null {
  const style = matchXmlElementsOrSelfClosing(paragraphXml, 'w:pStyle')[0];
  const val = style ? (readXmlAttribute(style.openTag, 'w:val') ?? '') : '';
  const match = /^Heading(\d)$/i.exec(val) ?? /^Title$/i.exec(val);
  if (!match) return null;
  if (/^Title$/i.test(val)) return 1;
  const parsed = Number(match[1]);
  if (parsed <= 1) return 1;
  return parsed === 2 ? 2 : 3;
}

function readParagraphListInfo(
  paragraphXml: string,
  orderedNumIds: ReadonlySet<string>,
): { ordered: boolean } | null {
  const numPr = matchXmlElements(paragraphXml, 'w:numPr')[0];
  if (!numPr) return null;
  const numIdTag = matchXmlElementsOrSelfClosing(numPr.inner, 'w:numId')[0];
  const numId = numIdTag ? readXmlAttribute(numIdTag.openTag, 'w:val') : null;
  return { ordered: numId !== null && orderedNumIds.has(numId) };
}

function extractRuns(paragraphXml: string): DocxRun[] {
  const runs: DocxRun[] = [];
  for (const run of matchXmlElements(paragraphXml, 'w:r')) {
    const text = stripXmlTags(
      matchXmlElements(run.inner, 'w:t')
        .map((t) => t.inner)
        .join(''),
    );
    if (text === '') continue;
    const props = matchXmlElements(run.inner, 'w:rPr')[0]?.inner ?? '';
    const bold = /<w:b(?:\s+w:val="(?:1|true)")?\s*\/>/.test(props);
    const italic = /<w:i(?:\s+w:val="(?:1|true)")?\s*\/>/.test(props);
    runs.push({
      text,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
    });
  }
  return runs;
}

function parseTableRows(tableXml: string): string[][] {
  return matchXmlElements(tableXml, 'w:tr')
    .map((row) =>
      matchXmlElements(row.inner, 'w:tc').map((cell) =>
        matchXmlElements(cell.inner, 'w:p')
          .map((p) =>
            stripXmlTags(
              matchXmlElements(p.inner, 'w:t')
                .map((t) => t.inner)
                .join(''),
            ).trim(),
          )
          .filter((line) => line !== '')
          .join(' '),
      ),
    )
    .filter((cells) => cells.some((cell) => cell !== ''));
}
