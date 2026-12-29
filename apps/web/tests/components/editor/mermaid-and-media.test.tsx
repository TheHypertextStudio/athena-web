import { serializeDocumentMedia } from '@docket/markdown-tree';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import mermaid from 'mermaid';
import { MermaidBlock } from '@/components/editor/mermaid-block';
import { StaticMarkdown } from '@/components/editor/static-markdown';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn(async (code: string) => {
      if (code.includes('BROKEN')) throw new Error('syntax error');
    }),
    render: vi.fn(async () => ({
      svg: '<svg role="img" aria-label="Rendered flowchart"><text>Ship</text></svg>',
    })),
  },
}));

describe('MermaidBlock', () => {
  it('renders a diagram with Source toggle', async () => {
    render(<MermaidBlock code="flowchart LR\n  A --> B" />);
    expect(await screen.findByText('Ship')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Source' }));
    expect(screen.getByText(/flowchart LR/)).toBeInTheDocument();
  });

  it('degrades to a banner and source text on syntax errors', async () => {
    render(<MermaidBlock code="BROKEN diagram" />);
    await waitFor(() => {
      expect(
        screen.getByText('Could not render diagram. Check the diagram syntax.'),
      ).toBeInTheDocument();
    });
    expect(screen.getByText('BROKEN diagram')).toBeInTheDocument();
  });

  it('respects explicit light data-theme even when OS prefers dark', async () => {
    document.documentElement.dataset['theme'] = 'light';
    const mediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const initSpy = vi.mocked(mermaid.initialize);
    initSpy.mockClear();

    try {
      render(<MermaidBlock code="flowchart LR\n  X --> Y" />);
      expect(await screen.findByText('Ship')).toBeInTheDocument();
      expect(initSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          theme: 'neutral',
        }),
      );
    } finally {
      delete document.documentElement.dataset['theme'];
      mediaSpy.mockRestore();
    }
  });
});

describe('StaticMarkdown document media blocks', () => {
  it('renders video, audio, and downloadable file cards from portable Markdown', () => {
    const md = [
      serializeDocumentMedia({
        version: 1,
        kind: 'video',
        src: '/v1/orgs/org1/document-media/v1',
        fileName: 'walkthrough.mp4',
        mimeType: 'video/mp4',
        byteSize: 2048,
        caption: 'UI tour',
      }),
      serializeDocumentMedia({
        version: 1,
        kind: 'audio',
        src: '/v1/orgs/org1/document-media/a1',
        fileName: 'voice.wav',
        mimeType: 'audio/wav',
        byteSize: 1024,
      }),
      serializeDocumentMedia({
        version: 1,
        kind: 'file',
        src: '/v1/orgs/org1/document-media/f1',
        fileName: 'archive.zip',
        mimeType: 'application/zip',
        byteSize: 4096,
      }),
    ].join('\n\n');

    render(<StaticMarkdown value={md} />);
    expect(screen.getByLabelText('walkthrough.mp4').tagName).toBe('VIDEO');
    expect(screen.getByText('UI tour')).toBeInTheDocument();
    expect(screen.getByLabelText('voice.wav').tagName).toBe('AUDIO');
    expect(screen.getByText('archive.zip')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download/i })).toHaveAttribute(
      'href',
      '/v1/orgs/org1/document-media/f1',
    );

    const pdfMd = serializeDocumentMedia({
      version: 1,
      kind: 'file',
      src: '/v1/orgs/org1/document-media/p1',
      fileName: 'review.pdf',
      mimeType: 'application/pdf',
      byteSize: 8192,
    });
    const { container } = render(<StaticMarkdown value={pdfMd} />);
    expect(
      container.querySelector(
        '[data-docket-media="1"] svg[data-testid="PictureAsPdfOutlinedIcon"]',
      ),
    ).not.toBeNull();
  });
});
