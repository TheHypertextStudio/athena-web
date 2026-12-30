import {
  Blueprint,
  FileGeneric,
  FileImage,
  FilePdf,
  FilePresentation,
  FileSpreadsheet,
  FileText,
  FileVideo,
  SoundWave,
} from '@docket/ui/icons';
import { TooltipProvider } from '@docket/ui/primitives';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DocxViewer } from '@/components/library/viewers/docx-viewer';
import { isMarkdownFile, MarkdownViewer } from '@/components/library/viewers/markdown-viewer';
import { isMermaidFile, MermaidViewer } from '@/components/library/viewers/mermaid-viewer';
import { SlideDeckViewer } from '@/components/library/viewers/slide-deck-viewer';
import { SpreadsheetViewer } from '@/components/library/viewers/spreadsheet-viewer';
import { ResourceDetails } from '@/components/library/resource-details';
import { fileFormatIcon } from '@/components/library/resource-icon';
import { ResourceSurface } from '@/components/library/resource-surface';
import type { LibraryItem } from '@/components/library/resource-item-data';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn(async (code: string) => {
      if (code.includes('BROKEN')) throw new Error('syntax error');
    }),
    render: vi.fn(async () => ({
      svg: '<svg role="img" aria-label="Rendered diagram"><text>Pipeline</text></svg>',
    })),
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
});

function mockBytesResponse(bytes: Uint8Array, status = 200): void {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(new Uint8Array(bytes), {
      status,
      headers: { 'content-length': String(bytes.byteLength) },
    }),
  );
}

describe('artifact viewers', () => {
  it('renders a multi-sheet xlsx workbook and switches between sheets', async () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8(
        '<workbook><sheets><sheet name="Summary" r:id="rId1"/><sheet name="Costs" r:id="rId2"/></sheets></workbook>',
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="inlineStr"><is><t>Quarter</t></is></c><c r="B1" t="inlineStr"><is><t>Revenue</t></is></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>Q1</t></is></c><c r="B2"><v>425000</v></c></row>' +
          '</sheetData></worksheet>',
      ),
      'xl/worksheets/sheet2.xml': strToU8(
        '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>Infra</t></is></c><c r="B2"><v>12000</v></c></row>' +
          '</sheetData></worksheet>',
      ),
    });
    mockBytesResponse(xlsx);
    render(
      <SpreadsheetViewer
        downloadUrl="/v1/orgs/org1/file"
        mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        title="Budget"
        fileName="budget.xlsx"
      />,
    );
    expect(await screen.findByText('425000')).toBeInTheDocument();
    const summaryTab = screen.getByRole('tab', { name: 'Summary' });
    const costsTab = screen.getByRole('tab', { name: 'Costs' });
    expect(summaryTab).toHaveAttribute('tabindex', '0');
    expect(costsTab).toHaveAttribute('tabindex', '-1');
    expect(summaryTab).toHaveClass('coarse:h-10');
    summaryTab.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(costsTab).toHaveFocus();
    expect(costsTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('12000')).toBeInTheDocument();
    await userEvent.keyboard('{Home}');
    expect(summaryTab).toHaveFocus();
    expect(await screen.findByText('425000')).toBeInTheDocument();
    await userEvent.keyboard('{End}');
    expect(costsTab).toHaveFocus();
  });

  it('renders a csv file as a grid and shows a fallback download banner on fetch error', async () => {
    mockBytesResponse(strToU8('Metric,Value\nLatency,42\n'));
    const { rerender } = render(
      <SpreadsheetViewer
        downloadUrl="/v1/orgs/org1/metrics.csv"
        mimeType="text/csv"
        title="Metrics"
        fileName="metrics.csv"
      />,
    );
    expect(await screen.findByText('Latency')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();

    mockBytesResponse(new Uint8Array(), 500);
    rerender(
      <SpreadsheetViewer
        downloadUrl="/v1/orgs/org1/broken.csv"
        mimeType="text/csv"
        title="Broken"
        fileName="broken.csv"
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Could not preview this spreadsheet.')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /Download/i })).toHaveAttribute(
      'href',
      '/v1/orgs/org1/broken.csv',
    );
  });

  it('navigates pptx slides and toggles speaker notes', async () => {
    const pptx = zipSync({
      'ppt/slides/slide1.xml': strToU8(
        '<p:sld><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><a:p><a:t>Overview</a:t></a:p></p:sp></p:sld>',
      ),
      'ppt/slides/slide2.xml': strToU8(
        '<p:sld><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><a:p><a:t>Roadmap</a:t></a:p></p:sp></p:sld>',
      ),
      'ppt/notesSlides/notesSlide1.xml': strToU8(
        '<p:notes><a:p><a:t>Open with retention numbers.</a:t></a:p></p:notes>',
      ),
    });
    mockBytesResponse(pptx);
    render(
      <TooltipProvider>
        <SlideDeckViewer
          downloadUrl="/v1/orgs/org1/deck.pptx"
          title="Board deck"
          fileName="deck.pptx"
        />
      </TooltipProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to slide 1' })).not.toBeInTheDocument();
    const notesButton = screen.getByRole('button', { name: /Speaker notes/i });
    expect(notesButton).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(notesButton);
    expect(screen.getByText('Open with retention numbers.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByRole('heading', { name: 'Roadmap' })).toBeInTheDocument();
  });

  it('renders formatted docx sections and tables', async () => {
    const docx = zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Architecture Memo</w:t></w:r></w:p>' +
          '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Key finding</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      ),
    });
    mockBytesResponse(docx);
    render(<DocxViewer downloadUrl="/v1/orgs/org1/memo.docx" title="Memo" fileName="memo.docx" />);
    expect(await screen.findByRole('heading', { name: 'Architecture Memo' })).toBeInTheDocument();
    expect(screen.getByText('Key finding').tagName).toBe('STRONG');
    expect(screen.queryByText(/DOCX ·/)).not.toBeInTheDocument();
  });

  it('exposes inline PDF Open link for comment and update deliverables', () => {
    const item = {
      orgId: 'org_1',
      id: 'att_1',
      title: 'Review.pdf',
      sourceUrl: null,
      description: null,
      updatedAt: new Date().toISOString(),
      usedIn: [],
      usedBy: { total: 0, groups: [] },
      excerpt: null,
      metadata: {
        kind: 'file',
        subjectType: 'comment',
        subjectId: 'cmt_1',
        fileName: 'Review.pdf',
        mimeType: 'application/pdf',
        byteSize: 2048,
        downloadUrl: '/v1/orgs/org_1/deliverables/att_1/download',
      },
    } as unknown as LibraryItem;

    render(
      <TooltipProvider>
        <ResourceDetails item={item} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('link', { name: /Open/i })).toHaveAttribute(
      'href',
      '/v1/orgs/org_1/deliverables/att_1/preview',
    );
  });

  it('renders full .md files past 4000 chars with Preview/Source toggle and octet-stream detection', async () => {
    expect(isMarkdownFile('application/octet-stream', 'handbook.md')).toBe(true);
    expect(isMarkdownFile('text/plain', 'notes.MARKDOWN')).toBe(true);
    expect(isMarkdownFile('text/plain', 'readme.txt')).toBe(false);

    const padding = 'Paragraph body line. '.repeat(220);
    const markdown = `# Handbook\n\n${padding}\n\n## Tail Section\n\nVisible past four thousand characters.`;
    mockBytesResponse(strToU8(markdown));

    render(
      <TooltipProvider>
        <MarkdownViewer
          downloadUrl="/v1/orgs/org1/handbook.md"
          title="Handbook"
          fileName="handbook.md"
        />
      </TooltipProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Handbook' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tail Section' })).toBeInTheDocument();
    expect(screen.getByText('Visible past four thousand characters.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Source' }));
    expect(screen.getByText(/## Tail Section/)).toBeInTheDocument();
  });

  it('shows a download fallback when Markdown fails to load', async () => {
    mockBytesResponse(strToU8('nope'), 500);
    render(
      <MarkdownViewer downloadUrl="/v1/orgs/org1/broken.md" title="Broken" fileName="broken.md" />,
    );
    expect(
      await screen.findByText('Could not preview this Markdown document.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download/i })).toHaveAttribute(
      'href',
      '/v1/orgs/org1/broken.md',
    );
  });

  it('portals viewer controls into the unified ResourceSurface header without nested rounded cards', async () => {
    mockBytesResponse(strToU8('# Unified Spec\n\nFull bleed body.'));
    const item = {
      orgId: 'org_1',
      id: 'att_md',
      title: 'Unified-Spec.md',
      sourceUrl: null,
      description: null,
      updatedAt: new Date().toISOString(),
      usedIn: [{ kind: 'project', id: 'p1', title: 'Platform Launch' }],
      usedBy: { total: 0, groups: [] },
      excerpt: null,
      metadata: {
        kind: 'file',
        subjectType: 'project',
        subjectId: 'p1',
        fileName: 'Unified-Spec.md',
        mimeType: 'text/markdown',
        byteSize: 32,
        downloadUrl: '/v1/orgs/org1/unified.md',
      },
    } as unknown as LibraryItem;

    const { container } = render(
      <TooltipProvider>
        <ResourceSurface
          item={item}
          Heading="h1"
          leadingNavigation={
            <a href="/orgs/org_1/library" aria-label="Back to Library">
              Back
            </a>
          }
        />
      </TooltipProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Unified Spec' })).toBeInTheDocument();
    const header = container.querySelector('header');
    expect(header).toHaveTextContent('Unified-Spec.md');
    expect(header).toHaveTextContent('Preview');
    expect(header).toHaveTextContent('Source');
    expect(screen.getByRole('button', { name: 'Copy Markdown source' })).toBeInTheDocument();
    expect(header).toContainElement(screen.getByRole('button', { name: 'Copy Markdown source' }));
    expect(header?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const backLink = screen.getByRole('link', { name: 'Back to Library' });
    const titleHeading = screen.getByRole('heading', { name: 'Unified-Spec.md' });
    expect(
      backLink.compareDocumentPosition(titleHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const footer = container.querySelector('footer');
    expect(footer).toHaveTextContent('MD');
    expect(footer).toHaveTextContent('Platform Launch');
    const viewerSection = screen.getByRole('region', { name: 'Markdown preview: Unified-Spec.md' });
    expect(viewerSection.className).not.toContain('rounded-xl');
    expect(viewerSection.querySelector('.rounded-xl')).toBeNull();
  });

  it('maps MIME types and filename extensions to canonical file-format icons', () => {
    expect(fileFormatIcon('application/pdf', 'spec.pdf')).toBe(FilePdf);
    expect(fileFormatIcon('application/octet-stream', 'deck.pptx')).toBe(FilePresentation);
    expect(fileFormatIcon('text/csv', 'metrics.csv')).toBe(FileSpreadsheet);
    expect(fileFormatIcon('application/octet-stream', 'handbook.md')).toBe(FileText);
    expect(
      fileFormatIcon(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'memo.docx',
      ),
    ).toBe(FileText);
    expect(fileFormatIcon('image/png', 'diagram.png')).toBe(FileImage);
    expect(fileFormatIcon('video/mp4', 'demo.mp4')).toBe(FileVideo);
    expect(fileFormatIcon('audio/wav', 'note.wav')).toBe(SoundWave);
    expect(fileFormatIcon('application/zip', 'archive.zip')).toBe(FileGeneric);
    expect(fileFormatIcon('text/vnd.mermaid', 'architecture.mmd')).toBe(Blueprint);
    expect(fileFormatIcon('application/octet-stream', 'flow.mermaid')).toBe(Blueprint);
  });

  it('renders standalone .mmd files through the unified ResourceSurface header and falls back on error', async () => {
    expect(isMermaidFile('text/vnd.mermaid', 'architecture.mmd')).toBe(true);
    expect(isMermaidFile('text/plain; charset=utf-8', 'flow.MERMAID')).toBe(true);
    expect(isMermaidFile('text/plain', 'notes.txt')).toBe(false);

    mockBytesResponse(strToU8('flowchart LR\n  A --> B'));
    const item = {
      orgId: 'org_1',
      id: 'att_mmd',
      title: 'System-Architecture.mmd',
      sourceUrl: null,
      description: null,
      updatedAt: new Date().toISOString(),
      usedIn: [{ kind: 'project', id: 'p1', title: 'Platform Launch' }],
      usedBy: { total: 0, groups: [] },
      excerpt: null,
      metadata: {
        kind: 'file',
        subjectType: 'project',
        subjectId: 'p1',
        fileName: 'System-Architecture.mmd',
        mimeType: 'text/vnd.mermaid',
        byteSize: 25,
        downloadUrl: '/v1/orgs/org1/architecture.mmd',
      },
    } as unknown as LibraryItem;

    const { container, unmount } = render(
      <TooltipProvider>
        <ResourceSurface item={item} Heading="h1" />
      </TooltipProvider>,
    );

    expect(await screen.findByText('Pipeline')).toBeInTheDocument();
    const header = container.querySelector('header');
    expect(header).toHaveTextContent('System-Architecture.mmd');
    expect(header).toHaveTextContent('Diagram');
    expect(header).toHaveTextContent('Source');
    expect(header).toContainElement(screen.getByRole('button', { name: 'Copy diagram source' }));
    expect(header?.querySelector('svg[data-testid="ArchitectureOutlinedIcon"]')).not.toBeNull();
    unmount();

    mockBytesResponse(strToU8('nope'), 500);
    render(
      <MermaidViewer downloadUrl="/v1/orgs/org1/broken.mmd" title="Broken" fileName="broken.mmd" />,
    );
    expect(await screen.findByText('Could not preview this diagram.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download/i })).toHaveAttribute(
      'href',
      '/v1/orgs/org1/broken.mmd',
    );
  });
});
