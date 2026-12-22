/** `@docket/api` — which `search_document` columns a listing loads. */
import { getTableColumns, sql } from 'drizzle-orm';

/**
 * The columns behind a listing: browse pages, recent documents and mention cards.
 *
 * @remarks
 * Leaves out the full-text vector, which only the database reads, and the body of an attachment.
 * That body is the text inside the file. It can run to tens of thousands of characters, and a
 * listing shows the title and summary.
 */
export async function listedDocumentColumns() {
  const { searchDocument } = await import('@docket/db');
  const { textVector: _textVector, ...columns } = getTableColumns(searchDocument);
  return {
    ...columns,
    body: sql<
      string | null
    >`case when ${columns.kind} = 'attachment' then null else ${columns.body} end`,
  };
}
