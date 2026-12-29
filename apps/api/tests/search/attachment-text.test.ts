/** `attachmentText` — the words inside an uploaded file, as the search index stores them. */
import type { attachment } from '@docket/db';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';

import { attachmentText, INDEXED_TEXT_LIMIT } from '../../src/search/attachment-text';
import { getDb } from '../support/routes-harness';

const OFFICE = 'application/vnd.openxmlformats-officedocument';

/** A one-page PDF that draws `words`. */
function pdf(words: string): Uint8Array {
  const draw = `BT /F1 24 Tf 72 700 Td (${words}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${String(draw.length)} >>\nstream\n${draw}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const body = objects.map((object, i) => `${String(i + 1)} 0 obj\n${object}\nendobj\n`).join('');
  return strToU8(`%PDF-1.4\n${body}trailer\n<< /Root 1 0 R /Size 6 >>\n%%EOF`);
}

/** Store `bytes` and describe the attachment that holds them. */
async function stored(
  bytes: Uint8Array,
  mimeType: string,
): Promise<typeof attachment.$inferSelect> {
  const schema = await getDb();
  const { getContainer } = await import('../../src/container');
  const blobKey = `attachment-text/${schema.genId()}`;
  await getContainer().blob.put(blobKey, bytes, mimeType);
  const row: Partial<typeof attachment.$inferSelect> = {
    kind: 'file',
    blobKey,
    mimeType,
    byteSize: bytes.byteLength,
  };
  return row as typeof attachment.$inferSelect;
}

describe('attachmentText', () => {
  beforeAll(async () => {
    await getDb();
  });

  it.each([
    ['text', 'text/markdown', strToU8('# Budget\nThe viaduct opens in May.')],
    ['PDF', 'application/pdf', pdf('The viaduct opens in May.')],
    [
      'Word',
      `${OFFICE}.wordprocessingml.document`,
      zipSync({
        'word/document.xml': strToU8(
          '<w:p><w:r><w:t>The via</w:t></w:r><w:r><w:t>duct opens</w:t></w:r></w:p>',
        ),
      }),
    ],
    [
      'Excel',
      `${OFFICE}.spreadsheetml.sheet`,
      zipSync({ 'xl/sharedStrings.xml': strToU8('<sst><si><t>viaduct</t></si></sst>') }),
    ],
    [
      'PowerPoint',
      `${OFFICE}.presentationml.presentation`,
      zipSync({ 'ppt/slides/slide1.xml': strToU8('<a:p><a:t>A viaduct &amp; a tram</a:t></a:p>') }),
    ],
  ])('reads the words in a %s file', async (_name, mimeType, bytes) => {
    expect(await attachmentText(await stored(bytes, mimeType))).toContain('viaduct');
  });

  it('keeps separate paragraphs apart and decodes markup', async () => {
    const bytes = zipSync({
      'word/document.xml': strToU8('<w:p><w:t>Tram</w:t></w:p><w:p><w:t>Q&amp;A</w:t></w:p>'),
    });
    expect(await attachmentText(await stored(bytes, `${OFFICE}.wordprocessingml.document`))).toBe(
      'Tram\nQ&A',
    );
  });

  it('has nothing to index for an image, a damaged file or a file that is gone', async () => {
    expect(await attachmentText(await stored(strToU8('png'), 'image/png'))).toBeNull();
    expect(await attachmentText(await stored(strToU8('not a pdf'), 'application/pdf'))).toBeNull();
    const gone = await stored(strToU8('text'), 'text/plain');
    expect(await attachmentText({ ...gone, blobKey: 'attachment-text/missing' })).toBeNull();
  });

  it('drops NUL characters and cuts a very long file', async () => {
    const long = `a\0b ${'word '.repeat(INDEXED_TEXT_LIMIT)}`;
    const text = await attachmentText(await stored(strToU8(long), 'text/plain'));
    expect(text).toHaveLength(INDEXED_TEXT_LIMIT);
    expect(text?.startsWith('ab ')).toBe(true);
  });

  it('indexes numeric-only, multi-sheet, date, boolean, inline string, and cached formula xlsx cells', async () => {
    const bytes = zipSync({
      'xl/workbook.xml': strToU8(
        '<workbook><sheets><sheet name="Budget" r:id="rId1"/><sheet name="Totals" r:id="rId2"/></sheets></workbook>',
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
      'xl/styles.xml': strToU8(
        '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData>' +
          '<row r="1"><c r="A1"><v>987654</v></c><c r="B1" s="1"><v>46023</v></c><c r="C1" t="b"><v>1</v></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>Northline</t></is></c><c r="B2"><f>A1*2</f><v>1975308</v></c></row>' +
          '</sheetData></worksheet>',
      ),
      'xl/worksheets/sheet2.xml': strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData></worksheet>',
      ),
    });
    const text = await attachmentText(await stored(bytes, `${OFFICE}.spreadsheetml.sheet`));
    expect(text).toContain('987654');
    expect(text).toContain('2026-01-01');
    expect(text).toContain('TRUE');
    expect(text).toContain('Northline');
    expect(text).toContain('1975308');
    expect(text).toContain('42');
  });

  it('returns null for malformed xlsx archives and oversized attachments', async () => {
    const malformed = await stored(strToU8('corrupt'), `${OFFICE}.spreadsheetml.sheet`);
    expect(await attachmentText(malformed)).toBeNull();
    const oversized = await stored(strToU8('big'), 'text/plain');
    expect(await attachmentText({ ...oversized, byteSize: 26 * 1024 * 1024 })).toBeNull();
  });

  it('decodes .md files uploaded as application/octet-stream', async () => {
    const md = await stored(
      strToU8('# Runbook\n\nRotate keys quarterly.'),
      'application/octet-stream',
    );
    const text = await attachmentText({ ...md, fileName: 'runbook.md' });
    expect(text).toContain('# Runbook');
    expect(text).toContain('Rotate keys quarterly.');
  });
});
