/** Structured `.xlsx` and `.csv` spreadsheet parser and plain-text extractor. */
import { strFromU8, unzipSync } from 'fflate';

import {
  compareNumberedPartNames,
  DEFAULT_MAX_OFFICE_PART_BYTES,
  matchXmlElements,
  matchXmlElementsOrSelfClosing,
  readXmlAttribute,
  stripXmlTags,
  type XmlElementMatch,
} from './xml';

/** Bounds applied while parsing a spreadsheet preview. */
export interface SpreadsheetParseLimits {
  readonly maxRows?: number;
  readonly maxCols?: number;
  readonly maxPartBytes?: number;
}

/** One parsed worksheet or CSV table ready for grid rendering. */
export interface ParsedSheet {
  readonly name: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly totalRows: number;
  readonly totalCols: number;
  readonly numericColumns: readonly boolean[];
  readonly truncated: boolean;
}

/** Parsed spreadsheet workbook containing one or more sheets. */
export interface ParsedSpreadsheet {
  readonly kind: 'xlsx' | 'csv';
  readonly sheets: readonly ParsedSheet[];
}

const DEFAULT_MAX_ROWS = 200;
const DEFAULT_MAX_COLS = 50;
const BUILTIN_DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

/** Parse a `.xlsx` or `.csv` file into bounded structured sheets for preview rendering. */
export function parseSpreadsheet(
  bytes: Uint8Array,
  mimeType: string,
  limits: SpreadsheetParseLimits = {},
): ParsedSpreadsheet {
  const maxRows = limits.maxRows ?? DEFAULT_MAX_ROWS;
  const maxCols = limits.maxCols ?? DEFAULT_MAX_COLS;
  const lower = mimeType.toLowerCase();
  if (lower.includes('csv') || lower === 'text/tab-separated-values') {
    const delimiter = lower === 'text/tab-separated-values' ? '\t' : ',';
    const text = strFromU8(bytes).replace(/^\uFEFF/, '');
    const grid = parseDelimited(text, delimiter);
    return { kind: 'csv', sheets: [toParsedSheet({ name: 'Sheet 1', grid, maxRows, maxCols })] };
  }
  const maxPartBytes = limits.maxPartBytes ?? DEFAULT_MAX_OFFICE_PART_BYTES;
  return { kind: 'xlsx', sheets: parseXlsxSheets(bytes, maxRows, maxCols, maxPartBytes) };
}

/** Extract searchable tab-separated text from all sheets of an `.xlsx` workbook. */
export function extractSpreadsheetText(
  bytes: Uint8Array,
  maxPartBytes: number = DEFAULT_MAX_OFFICE_PART_BYTES,
): string {
  const sheets = parseXlsxSheets(
    bytes,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER,
    maxPartBytes,
  );
  const sections: string[] = [];
  for (const sheet of sheets) {
    const lines = [sheet.name];
    if (sheet.headers.length > 0) lines.push(sheet.headers.join('\t'));
    for (const row of sheet.rows) {
      if (row.some((cell) => cell !== '')) lines.push(row.join('\t'));
    }
    if (lines.length > 1) sections.push(lines.join('\n'));
  }
  if (sections.length > 0) return sections.join('\n\n');
  const files = unzipSync(bytes, {
    filter: (file) => file.name === 'xl/sharedStrings.xml' && file.originalSize <= maxPartBytes,
  });
  return readSharedStrings(files['xl/sharedStrings.xml']).join('\n');
}

/** Parse RFC-4180 CSV or TSV text into a matrix of cell strings. */
export function parseDelimited(text: string, delimiter = ','): string[][] {
  const state: DelimitedParserState = { rows: [], row: [], cell: '', inQuotes: false };
  for (let i = 0; i < text.length; i += 1) {
    i = stepDelimited(text, i, delimiter, state);
  }
  if (state.cell !== '' || state.row.length > 0) {
    state.row.push(state.cell);
    state.rows.push(state.row);
  }
  return state.rows.filter((entry) => entry.some((value) => value !== ''));
}

interface DelimitedParserState {
  readonly rows: string[][];
  row: string[];
  cell: string;
  inQuotes: boolean;
}

function stepDelimited(
  text: string,
  index: number,
  delimiter: string,
  state: DelimitedParserState,
): number {
  const ch = text[index] ?? '';
  if (state.inQuotes) {
    if (ch === '"' && text[index + 1] === '"') {
      state.cell += '"';
      return index + 1;
    }
    if (ch === '"') state.inQuotes = false;
    else state.cell += ch;
    return index;
  }
  if (ch === '"') state.inQuotes = true;
  else if (ch === delimiter) {
    state.row.push(state.cell);
    state.cell = '';
  } else if (ch === '\r' || ch === '\n') {
    state.row.push(state.cell);
    state.rows.push(state.row);
    state.row = [];
    state.cell = '';
    if (ch === '\r' && text[index + 1] === '\n') return index + 1;
  } else {
    state.cell += ch;
  }
  return index;
}

interface SheetDescriptor {
  readonly name: string;
  readonly path: string;
}

interface WorkbookContext {
  readonly sharedStrings: readonly string[];
  readonly dateStyleIndices: ReadonlySet<number>;
}

function parseXlsxSheets(
  bytes: Uint8Array,
  maxRows: number,
  maxCols: number,
  maxPartBytes: number,
): ParsedSheet[] {
  const files = unzipSync(bytes, {
    filter: (file) => isSpreadsheetPart(file.name) && file.originalSize <= maxPartBytes,
  });
  const sharedStrings = readSharedStrings(files['xl/sharedStrings.xml']);
  const dateStyleIndices = readDateStyleIndices(files['xl/styles.xml']);
  const descriptors = resolveSheetDescriptors(files);
  const context: WorkbookContext = { sharedStrings, dateStyleIndices };
  return descriptors.map((descriptor) => {
    const raw = files[descriptor.path];
    if (!raw) return toParsedSheet({ name: descriptor.name, grid: [], maxRows, maxCols });
    const grid = parseWorksheetXml(strFromU8(raw), context, maxRows + 1, maxCols);
    return toParsedSheet({
      name: descriptor.name,
      grid: grid.rows,
      maxRows,
      maxCols,
      knownTotalRows: grid.totalRows,
      knownTotalCols: grid.totalCols,
    });
  });
}

function isSpreadsheetPart(name: string): boolean {
  return (
    name === 'xl/workbook.xml' ||
    name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml' ||
    name === 'xl/styles.xml' ||
    /^xl\/worksheets\/[^/]+\.xml$/.test(name)
  );
}

function readSharedStrings(bytes: Uint8Array | undefined): string[] {
  if (!bytes) return [];
  const xml = strFromU8(bytes);
  return matchXmlElements(xml, 'si').map((item) => {
    const textRuns = matchXmlElements(item.inner, 't');
    if (textRuns.length > 0) return textRuns.map((run) => stripXmlTags(run.inner)).join('');
    return stripXmlTags(item.inner);
  });
}

function readDateStyleIndices(bytes: Uint8Array | undefined): Set<number> {
  const dateStyles = new Set<number>();
  if (!bytes) return dateStyles;
  const xml = strFromU8(bytes);
  const customDateFormats = readCustomDateFormatIds(xml);
  const cellXfsMatch = matchXmlElements(xml, 'cellXfs')[0];
  if (!cellXfsMatch) return dateStyles;
  const xfs = matchXmlElementsOrSelfClosing(cellXfsMatch.inner, 'xf');
  xfs.forEach((xf, index) => {
    const idAttr = readXmlAttribute(xf.openTag, 'numFmtId');
    if (idAttr === null) return;
    const fmtId = Number(idAttr);
    if (BUILTIN_DATE_FORMAT_IDS.has(fmtId) || customDateFormats.has(fmtId)) {
      dateStyles.add(index);
    }
  });
  return dateStyles;
}

function readCustomDateFormatIds(stylesXml: string): Set<number> {
  const ids = new Set<number>();
  const numFmts = matchXmlElements(stylesXml, 'numFmts')[0];
  if (!numFmts) return ids;
  for (const fmt of matchXmlElementsOrSelfClosing(numFmts.inner, 'numFmt')) {
    const id = readXmlAttribute(fmt.openTag, 'numFmtId');
    const code = readXmlAttribute(fmt.openTag, 'formatCode');
    if (!id || !code) continue;
    const cleaned = code
      .replace(/"[^"]*"/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .toLowerCase();
    if (/[ymdhis]/.test(cleaned) && !/^[$€£¥#,0.\s%+-]+$/.test(cleaned)) {
      ids.add(Number(id));
    }
  }
  return ids;
}

function resolveSheetDescriptors(files: Readonly<Record<string, Uint8Array>>): SheetDescriptor[] {
  const relTargets = readWorkbookRels(files['xl/_rels/workbook.xml.rels']);
  const workbookBytes = files['xl/workbook.xml'];
  if (workbookBytes) {
    const xml = strFromU8(workbookBytes);
    const sheets = matchXmlElementsOrSelfClosing(xml, 'sheet');
    const resolved: SheetDescriptor[] = [];
    for (const sheet of sheets) {
      const name = readXmlAttribute(sheet.openTag, 'name') ?? `Sheet ${resolved.length + 1}`;
      const relId =
        readXmlAttribute(sheet.openTag, 'r:id') ?? readXmlAttribute(sheet.openTag, 'id');
      const target = relId ? relTargets.get(relId) : undefined;
      if (!target) continue;
      const normalized = normalizeSheetPath(target);
      if (files[normalized]) resolved.push({ name, path: normalized });
    }
    if (resolved.length > 0) return resolved;
  }
  return Object.keys(files)
    .filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name))
    .sort(compareNumberedPartNames)
    .map((path, index) => ({ name: `Sheet ${index + 1}`, path }));
}

function readWorkbookRels(bytes: Uint8Array | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!bytes) return map;
  const xml = strFromU8(bytes);
  for (const rel of matchXmlElementsOrSelfClosing(xml, 'Relationship')) {
    const id = readXmlAttribute(rel.openTag, 'Id');
    const target = readXmlAttribute(rel.openTag, 'Target');
    if (id && target) map.set(id, target);
  }
  return map;
}

function normalizeSheetPath(target: string): string {
  const trimmed = target.replace(/^\/+/, '');
  return trimmed.startsWith('xl/') ? trimmed : `xl/${trimmed}`;
}

interface ParsedWorksheetGrid {
  readonly rows: string[][];
  readonly totalRows: number;
  readonly totalCols: number;
}

function parseWorksheetXml(
  xml: string,
  context: WorkbookContext,
  rowLimit: number,
  colLimit: number,
): ParsedWorksheetGrid {
  const rowMatches = matchXmlElements(xml, 'row');
  const rows: string[][] = [];
  let maxColSeen = 0;
  let totalRows = 0;
  for (const rowMatch of rowMatches) {
    totalRows += 1;
    const cells = matchXmlElementsOrSelfClosing(rowMatch.inner, 'c');
    const rowWidth = computeRowWidth(cells);
    if (rowWidth > maxColSeen) maxColSeen = rowWidth;
    if (rows.length >= rowLimit) continue;
    const values = readRowValues(cells, context, Math.min(rowWidth, colLimit));
    rows.push(values);
  }
  return { rows, totalRows, totalCols: maxColSeen };
}

function computeRowWidth(cells: readonly XmlElementMatch[]): number {
  let maxCol = 0;
  cells.forEach((cell, fallbackIndex) => {
    const ref = readXmlAttribute(cell.openTag, 'r');
    const colIndex = ref ? columnIndexFromRef(ref) : fallbackIndex;
    if (colIndex + 1 > maxCol) maxCol = colIndex + 1;
  });
  return maxCol;
}

function readRowValues(
  cells: readonly XmlElementMatch[],
  context: WorkbookContext,
  width: number,
): string[] {
  const values = Array.from({ length: width }, () => '');
  cells.forEach((cell, fallbackIndex) => {
    const ref = readXmlAttribute(cell.openTag, 'r');
    const colIndex = ref ? columnIndexFromRef(ref) : fallbackIndex;
    if (colIndex >= width) return;
    values[colIndex] = decodeCellValue(cell.openTag, cell.inner, context);
  });
  return values;
}

function decodeCellValue(openTag: string, inner: string, context: WorkbookContext): string {
  const type = readXmlAttribute(openTag, 't') ?? '';
  if (type === 'inlineStr') return readInlineString(inner);
  const valueMatch = matchXmlElements(inner, 'v')[0];
  if (!valueMatch) return '';
  const raw = stripXmlTags(valueMatch.inner);
  const typed = decodeTypedCell(type, raw, context);
  if (typed !== null) return typed;
  const styleAttr = readXmlAttribute(openTag, 's');
  return context.dateStyleIndices.has(styleAttr === null ? -1 : Number(styleAttr))
    ? formatExcelSerialDate(raw)
    : raw;
}

function readInlineString(inner: string): string {
  const inline = matchXmlElements(inner, 'is')[0];
  return inline ? stripXmlTags(inline.inner) : stripXmlTags(inner);
}

function decodeTypedCell(type: string, raw: string, context: WorkbookContext): string | null {
  if (type === 's') {
    const index = Number(raw);
    return Number.isInteger(index) ? (context.sharedStrings[index] ?? '') : '';
  }
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  if (type === 'str' || type === 'e') return raw;
  return null;
}

function formatExcelSerialDate(raw: string): string {
  const serial = Number(raw);
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return raw;
  const millis = Math.round(EXCEL_EPOCH_MS + serial * MS_PER_DAY);
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toISOString().slice(0, 10);
}

function columnIndexFromRef(ref: string): number {
  const letters = /^[A-Za-z]+/.exec(ref)?.[0].toUpperCase() ?? '';
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, index - 1);
}

interface SheetBuildOptions {
  readonly name: string;
  readonly grid: readonly (readonly string[])[];
  readonly maxRows: number;
  readonly maxCols: number;
  readonly knownTotalRows?: number;
  readonly knownTotalCols?: number;
}

function toParsedSheet(options: SheetBuildOptions): ParsedSheet {
  const { name, grid, maxRows, maxCols, knownTotalRows, knownTotalCols } = options;
  const measuredCols = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const totalCols = knownTotalCols ?? measuredCols;
  const totalRows = knownTotalRows ?? grid.length;
  const visibleCols = Math.min(totalCols, maxCols);
  if (grid.length === 0) {
    return {
      name,
      headers: [],
      rows: [],
      totalRows: 0,
      totalCols: 0,
      numericColumns: [],
      truncated: false,
    };
  }
  const headerSource = grid[0] ?? [];
  const headers = Array.from({ length: visibleCols }, (_, index) => headerSource[index] ?? '');
  const body = grid
    .slice(1, maxRows + 1)
    .map((row) => Array.from({ length: visibleCols }, (_, index) => row[index] ?? ''));
  const numericColumns = Array.from({ length: visibleCols }, (_, col) =>
    isNumericColumn(body, col),
  );
  const dataRowCount = Math.max(0, totalRows - 1);
  return {
    name,
    headers,
    rows: body,
    totalRows: dataRowCount,
    totalCols,
    numericColumns,
    truncated: dataRowCount > maxRows || totalCols > maxCols,
  };
}

function isNumericColumn(rows: readonly (readonly string[])[], col: number): boolean {
  let seen = 0;
  for (const row of rows) {
    const value = (row[col] ?? '').trim();
    if (value === '') continue;
    seen += 1;
    if (!/^[-+]?[$€£¥]?\d[\d,]*(?:\.\d+)?%?$/.test(value)) return false;
  }
  return seen > 0;
}
