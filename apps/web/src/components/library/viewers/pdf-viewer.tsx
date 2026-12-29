'use client';

/** Interactive inline PDF viewer backed by `pdfjs-dist` with page and zoom controls. */
import { ChevronLeft, ChevronRight, FitScreen, OpenInNew, ZoomIn, ZoomOut } from '@docket/ui/icons';
import { Button, focusRing, IconButton, Surface } from '@docket/ui/primitives';
import {
  type JSX,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  ArtifactTooLargeError,
  fetchArtifactBytes,
} from './artifact-frame';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link PdfViewer}. */
export interface PdfViewerProps {
  /** Authorized URL returning the PDF bytes inline or as a download. */
  readonly src: string;
  /** Optional inline browser-tab URL for the "Open in tab" escape hatch. */
  readonly openUrl?: string | null | undefined;
  /** Optional download URL for fallback when rendering fails. */
  readonly downloadUrl?: string | null | undefined;
  /** Accessible document title. */
  readonly title: string;
  /** Original filename for download fallbacks. */
  readonly fileName?: string | null | undefined;
}

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2] as const;

/** Render an uploaded PDF inline with pagination, zoom, keyboard navigation, and download fallback. */
export function PdfViewer({
  src,
  openUrl,
  downloadUrl,
  title,
  fileName,
}: PdfViewerProps): JSX.Element {
  const { state, pdfRef } = usePdfDocument(src);
  const viewer = usePdfViewState(src, state.kind === 'ready' ? state.pageCount : 1);
  const { bleed } = useViewerHost();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWidth = useStageWidth(stageRef, state.kind);

  const rendering = usePdfPageRender({
    active: state.kind === 'ready',
    pdfRef,
    canvasRef,
    page: viewer.page,
    fitWidthPx: viewer.fitWidth ? stageWidth : null,
    zoom: viewer.zoom,
    onError: viewer.setRenderError,
  });

  if (state.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (state.kind === 'error' || viewer.renderError) {
    return (
      <ArtifactFallback
        title={pdfErrorMessage(state)}
        downloadUrl={downloadUrl ?? openUrl ?? src}
        fileName={fileName}
      />
    );
  }

  return (
    <ArtifactFrame
      ariaLabel={`PDF preview: ${title}`}
      onKeyDown={viewer.onKeyDown}
      meta={
        <PdfPageStepper page={viewer.page} pageCount={state.pageCount} onPageChange={viewer.goTo} />
      }
      controls={
        <PdfZoomButtons
          zoom={viewer.zoom}
          fitWidth={viewer.fitWidth}
          openUrl={bleed ? null : openUrl}
          onZoomStep={viewer.stepZoom}
          onFitWidth={viewer.resetFitWidth}
        />
      }
    >
      <div ref={stageRef} className={bleed ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'min-w-0'}>
        <Surface
          tone="well"
          shape="none"
          className={
            bleed
              ? 'flex min-h-0 flex-1 items-start justify-center overflow-auto p-2 @2xl:p-4'
              : 'flex max-h-[78dvh] min-h-60 items-start justify-center overflow-auto p-2'
          }
        >
          <Surface
            tone="page"
            shape="none"
            elevation="raised"
            className="ring-outline-variant/40 overflow-hidden ring-1"
          >
            <canvas
              ref={canvasRef}
              aria-label={`${title}, page ${viewer.page} of ${state.pageCount}`}
              className={`block max-w-none transition-opacity ${rendering ? 'opacity-75' : 'opacity-100'}`}
            />
          </Surface>
        </Surface>
      </div>
    </ArtifactFrame>
  );
}

function pdfErrorMessage(state: PdfLoadState): string {
  return state.kind === 'error' && state.reason === 'too_large'
    ? 'This PDF is too large to preview here.'
    : 'Could not render this PDF inline.';
}

interface PdfViewport {
  readonly width: number;
  readonly height: number;
}

interface PdfViewportParams {
  readonly scale: number;
}

interface PdfRenderParams {
  readonly canvas: HTMLCanvasElement;
  readonly canvasContext: CanvasRenderingContext2D;
  readonly viewport: PdfViewport;
}

interface PdfRenderTask {
  readonly promise: Promise<void>;
  cancel(): void;
}

interface PdfDocumentHandle {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPageHandle>;
}

interface LoadedPdf {
  readonly doc: PdfDocumentHandle;
  readonly destroy: () => Promise<void>;
}

interface PdfPageHandle {
  getViewport(params: PdfViewportParams): PdfViewport;
  render(params: PdfRenderParams): PdfRenderTask;
}

type PdfLoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly pageCount: number }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

interface PdfPageStepperProps {
  readonly page: number;
  readonly pageCount: number;
  readonly onPageChange: (page: number) => void;
}

function PdfPageStepper({ page, pageCount, onPageChange }: PdfPageStepperProps): JSX.Element {
  const [draft, setDraft] = useState(String(page));

  useEffect(() => {
    setDraft(String(page));
  }, [page]);

  const commitDraft = (): void => {
    const parsed = Number.parseInt(draft, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(page));
      return;
    }
    const clamped = Math.min(pageCount, Math.max(1, parsed));
    setDraft(String(clamped));
    if (clamped !== page) onPageChange(clamped);
  };

  return (
    <>
      <IconButton
        label="Previous page"
        variant="ghost"
        size="sm"
        disabled={page <= 1}
        onClick={() => {
          onPageChange(page - 1);
        }}
      >
        <ChevronLeft aria-hidden className="size-4" />
      </IconButton>
      <span className="inline-flex items-center gap-1 font-mono whitespace-nowrap tabular-nums">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={pageCount}
          aria-label="Page number"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitDraft();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              setDraft(String(page));
              event.currentTarget.blur();
            } else {
              event.stopPropagation();
            }
          }}
          className={`bg-surface-container-low text-on-surface text-label-medium coarse:h-9 coarse:w-12 h-6 w-11 [appearance:textfield] rounded-md px-1 text-center font-mono tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${focusRing}`}
        />
        <span>/ {pageCount}</span>
      </span>
      <IconButton
        label="Next page"
        variant="ghost"
        size="sm"
        disabled={page >= pageCount}
        onClick={() => {
          onPageChange(page + 1);
        }}
      >
        <ChevronRight aria-hidden className="size-4" />
      </IconButton>
    </>
  );
}

interface PdfZoomButtonsProps {
  readonly zoom: number;
  readonly fitWidth: boolean;
  readonly openUrl?: string | null | undefined;
  readonly onZoomStep: (direction: -1 | 1) => void;
  readonly onFitWidth: () => void;
}

function PdfZoomButtons({
  zoom,
  fitWidth,
  openUrl,
  onZoomStep,
  onFitWidth,
}: PdfZoomButtonsProps): JSX.Element {
  return (
    <>
      <IconButton
        label="Zoom out"
        variant="ghost"
        size="sm"
        disabled={!fitWidth && zoom <= ZOOM_STEPS[0]}
        onClick={() => {
          onZoomStep(-1);
        }}
      >
        <ZoomOut aria-hidden className="size-4" />
      </IconButton>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={fitWidth ? 'Fit width active' : 'Fit to width'}
        aria-pressed={fitWidth}
        className="font-mono tabular-nums"
        onClick={onFitWidth}
      >
        {fitWidth ? <FitScreen aria-hidden className="size-4" /> : `${Math.round(zoom * 100)}%`}
      </Button>
      <IconButton
        label="Zoom in"
        variant="ghost"
        size="sm"
        disabled={!fitWidth && zoom >= (ZOOM_STEPS.at(-1) ?? 2)}
        onClick={() => {
          onZoomStep(1);
        }}
      >
        <ZoomIn aria-hidden className="size-4" />
      </IconButton>
      {openUrl ? (
        <Button asChild variant="ghost" size="sm" iconOnly>
          <a
            href={openUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open PDF in new tab"
          >
            <OpenInNew aria-hidden className="size-4" />
          </a>
        </Button>
      ) : null}
    </>
  );
}

function usePdfViewState(src: string, pageCount: number) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<number>(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    setPage(1);
    setRenderError(false);
  }, [src]);

  const goTo = useCallback(
    (next: number): void => {
      setPage(Math.min(pageCount, Math.max(1, next)));
    },
    [pageCount],
  );
  const stepZoom = useCallback((direction: -1 | 1): void => {
    setFitWidth(false);
    setZoom((current) => nextZoomStep(current, direction));
  }, []);
  const resetFitWidth = useCallback((): void => {
    setFitWidth(true);
    setZoom(1);
  }, []);
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(page - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(page + 1);
      }
    },
    [goTo, page],
  );

  return {
    page,
    zoom,
    fitWidth,
    renderError,
    setRenderError,
    goTo,
    stepZoom,
    resetFitWidth,
    onKeyDown,
  };
}

function usePdfDocument(src: string): {
  readonly state: PdfLoadState;
  readonly pdfRef: RefObject<PdfDocumentHandle | null>;
} {
  const [state, setState] = useState<PdfLoadState>({ kind: 'loading' });
  const pdfRef = useRef<PdfDocumentHandle | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let loadedDestroy: (() => Promise<void>) | null = null;
    setState({ kind: 'loading' });

    void loadPdfDocument(src, controller.signal)
      .then((loaded) => {
        if (!active) {
          void loaded.destroy();
          return;
        }
        loadedDestroy = loaded.destroy;
        pdfRef.current = loaded.doc;
        setState({ kind: 'ready', pageCount: Math.max(1, loaded.doc.numPages) });
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        const tooLarge = error instanceof ArtifactTooLargeError;
        setState({ kind: 'error', reason: tooLarge ? 'too_large' : 'failed' });
      });

    return () => {
      active = false;
      controller.abort();
      if (loadedDestroy) {
        void loadedDestroy();
        pdfRef.current = null;
      }
    };
  }, [src]);

  return { state, pdfRef };
}

function useStageWidth(
  stageRef: RefObject<HTMLDivElement | null>,
  key: PdfLoadState['kind'],
): number {
  const [stageWidth, setStageWidth] = useState(640);
  const update = useCallback((): void => {
    const stage = stageRef.current;
    if (!stage) return;
    const next = Math.max(240, Math.floor(stage.clientWidth - 24));
    setStageWidth((current) => (Math.abs(current - next) > 8 ? next : current));
  }, [stageRef]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => {
      observer.disconnect();
    };
  }, [key, stageRef, update]);

  return stageWidth;
}

interface PdfPageRenderOptions {
  readonly active: boolean;
  readonly pdfRef: RefObject<PdfDocumentHandle | null>;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly page: number;
  readonly fitWidthPx: number | null;
  readonly zoom: number;
  readonly onError: (failed: boolean) => void;
}

function usePdfPageRender(options: PdfPageRenderOptions): boolean {
  const { active, pdfRef, canvasRef, page, fitWidthPx, zoom, onError } = options;
  const activeTaskRef = useRef<PdfRenderTask | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    if (!active) {
      setRendering(false);
      return undefined;
    }
    const doc = pdfRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas) return undefined;

    const state = { cancelled: false };
    const isCancelled = (): boolean => state.cancelled;
    setRendering(true);
    activeTaskRef.current?.cancel();
    const run = queueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (isCancelled()) return;
        await renderPdfPage({
          doc,
          pageNumber: page,
          canvas,
          fitWidthPx,
          zoom,
          activeTaskRef,
          isCancelled,
        });
        if (!isCancelled()) {
          setRendering(false);
          onError(false);
        }
      })
      .catch((error: unknown) => {
        if (isCancelled()) return;
        if (error instanceof Error && error.name === 'RenderingCancelledException') return;
        setRendering(false);
        onError(true);
      });
    queueRef.current = run;

    return () => {
      state.cancelled = true;
      activeTaskRef.current?.cancel();
    };
  }, [active, canvasRef, fitWidthPx, onError, page, pdfRef, zoom]);

  return rendering;
}

function nextZoomStep(currentZoom: number, direction: -1 | 1): number {
  const index = ZOOM_STEPS.findIndex((step) => step >= currentZoom - 0.01);
  const current = index === -1 ? 1 : index;
  const clamped = Math.min(ZOOM_STEPS.length - 1, Math.max(0, current + direction));
  return ZOOM_STEPS[clamped] ?? 1;
}

async function loadPdfDocument(src: string, signal: AbortSignal): Promise<LoadedPdf> {
  const bytes = await fetchArtifactBytes(src, MAX_PDF_BYTES, signal);
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const task = pdfjs.getDocument({ data: bytes });
  const doc = (await task.promise) as unknown as PdfDocumentHandle;
  return {
    doc,
    destroy: () => (typeof task.destroy === 'function' ? task.destroy() : Promise.resolve()),
  };
}

interface RenderPdfPageArgs {
  readonly doc: PdfDocumentHandle;
  readonly pageNumber: number;
  readonly canvas: HTMLCanvasElement;
  readonly fitWidthPx: number | null;
  readonly zoom: number;
  readonly activeTaskRef: RefObject<PdfRenderTask | null>;
  readonly isCancelled: () => boolean;
}

async function renderPdfPage(args: RenderPdfPageArgs): Promise<void> {
  const page = await args.doc.getPage(args.pageNumber);
  if (args.isCancelled()) return;
  const baseViewport = page.getViewport({ scale: 1 });
  const cssScale =
    args.fitWidthPx !== null && baseViewport.width > 0
      ? args.fitWidthPx / baseViewport.width
      : args.zoom;
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const viewport = page.getViewport({ scale: cssScale * dpr });
  const context = args.canvas.getContext('2d');
  if (!context) throw new Error('canvas_context_unavailable');
  args.canvas.width = Math.max(1, Math.floor(viewport.width));
  args.canvas.height = Math.max(1, Math.floor(viewport.height));
  args.canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  args.canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
  const renderTask = page.render({ canvas: args.canvas, canvasContext: context, viewport });
  args.activeTaskRef.current = renderTask;
  try {
    await renderTask.promise;
  } finally {
    if (args.activeTaskRef.current === renderTask) args.activeTaskRef.current = null;
  }
}
