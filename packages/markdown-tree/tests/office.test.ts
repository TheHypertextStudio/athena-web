import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  extractSpreadsheetText,
  parseDelimited,
  parseDocxDocument,
  parseSlideDeck,
  parseSpreadsheet,
} from '../src/office/index';

function numericXlsx(): Uint8Array {
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook><sheets><sheet name="Summary" r:id="rId1"/><sheet name="Headcount" r:id="rId2"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      '<sst><si><t>Quarter</t></si><si><t>Revenue</t></si><si><t>Launch</t></si></sst>',
    ),
    'xl/styles.xml': strToU8(
      '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>Active</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Q1</t></is></c><c r="B2"><v>425000</v></c><c r="C2" s="1"><v>46023</v></c><c r="D2" t="b"><v>1</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>Q2</t></is></c><c r="B3"><f>B2*1.2</f><v>510000</v></c><c r="C3" s="1"><v>46113</v></c><c r="D3" t="b"><v>0</v></c></row>' +
        '</sheetData></worksheet>',
    ),
    'xl/worksheets/sheet2.xml': strToU8(
      '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Team</t></is></c><c r="B1" t="inlineStr"><is><t>Count</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Platform</t></is></c><c r="B2"><v>8</v></c></row>' +
        '</sheetData></worksheet>',
    ),
  });
}

describe('office parsers', () => {
  it('parses RFC-4180 CSV with quoted commas and escaped quotes', () => {
    const csv =
      'Name,Note,Amount\r\n"Northline, Inc.","Said ""ship it""",1250\r\nBeta,Ready,340\r\n';
    const grid = parseDelimited(csv);
    expect(grid).toEqual([
      ['Name', 'Note', 'Amount'],
      ['Northline, Inc.', 'Said "ship it"', '1250'],
      ['Beta', 'Ready', '340'],
    ]);
    const parsed = parseSpreadsheet(strToU8(csv), 'text/csv');
    expect(parsed.kind).toBe('csv');
    expect(parsed.sheets[0]?.numericColumns).toEqual([false, false, true]);
  });

  it('extracts multi-sheet xlsx numbers, dates, booleans, inline strings, and cached formulas', () => {
    const bytes = numericXlsx();
    const parsed = parseSpreadsheet(
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(parsed.sheets.map((s) => s.name)).toEqual(['Summary', 'Headcount']);
    expect(parsed.sheets[0]?.rows).toEqual([
      ['Q1', '425000', '2026-01-01', 'TRUE'],
      ['Q2', '510000', '2026-04-01', 'FALSE'],
    ]);
    expect(parsed.sheets[0]?.numericColumns).toEqual([false, true, false, false]);
    const text = extractSpreadsheetText(bytes);
    expect(text).toContain('425000');
    expect(text).toContain('510000');
    expect(text).toContain('2026-01-01');
    expect(text).toContain('Platform');
    expect(text).toContain('TRUE');
  });

  it('sorts pptx slides numerically and extracts speaker notes', () => {
    const bytes = zipSync({
      'ppt/slides/slide10.xml': strToU8(
        '<p:sld><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><a:p><a:t>Wrap up</a:t></a:p></p:sp></p:sld>',
      ),
      'ppt/slides/slide2.xml': strToU8(
        '<p:sld>' +
          '<p:sp><p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><a:p><a:t>Metrics</a:t></a:p></p:sp>' +
          '<p:sp><a:p><a:pPr lvl="0"><a:buChar char="•"/></a:pPr><a:t>Retention up 12%</a:t></a:p></p:sp>' +
          '</p:sld>',
      ),
      'ppt/notesSlides/notesSlide2.xml': strToU8(
        '<p:notes><a:p><a:t>Highlight mobile cohorts.</a:t></a:p><a:p><a:t>2</a:t></a:p></p:notes>',
      ),
    });
    const deck = parseSlideDeck(bytes);
    expect(deck.slides.map((s) => s.title)).toEqual(['Metrics', 'Wrap up']);
    expect(deck.slides[0]?.blocks).toEqual([
      { kind: 'bullet', text: 'Retention up 12%', level: 0 },
    ]);
    expect(deck.slides[0]?.notes).toBe('Highlight mobile cohorts.');
  });

  it('parses docx headings, styled runs, lists, and tables', () => {
    const bytes = zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Security Review</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>Status: </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Approved</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item A</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item B</w:t></w:r></w:p>' +
          '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Control</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>State</w:t></w:r></w:p></w:tc></w:tr>' +
          '<w:tr><w:tc><w:p><w:r><w:t>CSP</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Pass</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
          '</w:body></w:document>',
      ),
    });
    const doc = parseDocxDocument(bytes);
    expect(doc.blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Security Review' },
      { kind: 'paragraph', runs: [{ text: 'Status: ' }, { text: 'Approved', bold: true }] },
      { kind: 'list', ordered: false, items: ['Item A', 'Item B'] },
      {
        kind: 'table',
        rows: [
          ['Control', 'State'],
          ['CSP', 'Pass'],
        ],
      },
    ]);
  });

  it('throws cleanly on malformed archives', () => {
    expect(() =>
      parseSpreadsheet(
        strToU8('not-a-zip'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ),
    ).toThrow();
  });
});
