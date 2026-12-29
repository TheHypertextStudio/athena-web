/** Shared pure parsers for Office Open XML (`.xlsx`, `.pptx`, `.docx`) and delimited files. */
export {
  parseDocxDocument,
  type DocxBlock,
  type DocxHeadingBlock,
  type DocxListBlock,
  type DocxParagraphBlock,
  type DocxRun,
  type DocxTableBlock,
  type ParsedDocxDocument,
} from './document';
export { parseSlideDeck, type ParsedSlide, type ParsedSlideDeck, type SlideBlock } from './slides';
export {
  extractSpreadsheetText,
  parseDelimited,
  parseSpreadsheet,
  type ParsedSheet,
  type ParsedSpreadsheet,
  type SpreadsheetParseLimits,
} from './spreadsheet';
export { DEFAULT_MAX_OFFICE_PART_BYTES } from './xml';
