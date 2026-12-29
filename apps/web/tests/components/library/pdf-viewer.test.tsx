import { TooltipProvider } from '@docket/ui/primitives';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pdfState = vi.hoisted(() => ({
  numPages: 12,
  renderedPages: [] as number[],
}));

interface MockViewportArgs {
  readonly scale: number;
}

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: pdfState.numPages,
      getPage: async (pageNumber: number) => {
        pdfState.renderedPages.push(pageNumber);
        return {
          getViewport: ({ scale }: MockViewportArgs) => ({
            width: 612 * scale,
            height: 792 * scale,
          }),
          render: () => ({
            promise: Promise.resolve(),
            cancel: () => undefined,
          }),
        };
      },
    }),
    destroy: async () => undefined,
  }),
}));

import { PdfViewer } from '@/components/library/viewers/pdf-viewer';

afterEach(() => {
  pdfState.renderedPages.length = 0;
  vi.restoreAllMocks();
});

describe('PdfViewer page jump', () => {
  it('jumps directly to a typed page and clamps out-of-range values', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(bytes, {
        status: 200,
        headers: { 'content-length': String(bytes.byteLength) },
      }),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      {} as CanvasRenderingContext2D,
    );

    render(
      <TooltipProvider>
        <PdfViewer src="/v1/orgs/org1/report.pdf" title="Quarterly report" />
      </TooltipProvider>,
    );

    const input = await screen.findByRole('spinbutton', { name: 'Page number' });
    expect(input).toHaveValue(1);

    await userEvent.clear(input);
    await userEvent.type(input, '9{Enter}');
    await waitFor(() => {
      expect(input).toHaveValue(9);
      expect(pdfState.renderedPages).toContain(9);
    });

    await userEvent.clear(input);
    await userEvent.type(input, '999{Enter}');
    await waitFor(() => {
      expect(input).toHaveValue(12);
    });

    await userEvent.clear(input);
    await userEvent.type(input, '0{Enter}');
    await waitFor(() => {
      expect(input).toHaveValue(1);
    });
  });
});
