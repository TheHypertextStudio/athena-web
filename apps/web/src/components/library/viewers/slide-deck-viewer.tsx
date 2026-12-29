'use client';

/** 16:9 structured slide-deck preview for uploaded `.pptx` presentations. */
import {
  parseSlideDeck,
  type ParsedSlide,
  type ParsedSlideDeck,
  type SlideBlock,
} from '@docket/markdown-tree/office';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, NotePen } from '@docket/ui/icons';
import { Button, IconButton, Surface } from '@docket/ui/primitives';
import { type JSX, type KeyboardEvent, useEffect, useState } from 'react';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  ArtifactTooLargeError,
  fetchArtifactBytes,
} from './artifact-frame';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link SlideDeckViewer}. */
export interface SlideDeckViewerProps {
  /** Authorized download URL supplying the `.pptx` archive bytes. */
  readonly downloadUrl: string;
  /** Accessible presentation title. */
  readonly title: string;
  /** Original filename for download fallbacks. */
  readonly fileName?: string | null | undefined;
}

const MAX_PPTX_BYTES = 20 * 1024 * 1024;

/** Render an uploaded PowerPoint presentation as navigable 16:9 slides with speaker notes. */
export function SlideDeckViewer({
  downloadUrl,
  title,
  fileName,
}: SlideDeckViewerProps): JSX.Element {
  const { state, slideIndex, setSlideIndex, notesOpen, toggleNotes } = useSlideDeck(downloadUrl);
  const { bleed } = useViewerHost();

  if (state.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (state.kind === 'error') {
    const message =
      state.reason === 'too_large'
        ? 'This presentation is too large to preview here.'
        : 'Could not preview this presentation.';
    return <ArtifactFallback title={message} downloadUrl={downloadUrl} fileName={fileName} />;
  }

  const { slides } = state.deck;
  const active = slides[slideIndex] ?? slides[0];
  if (!active) {
    return (
      <ArtifactFallback
        title="No readable slides were found in this presentation."
        downloadUrl={downloadUrl}
        fileName={fileName}
      />
    );
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSlideIndex((current) => Math.max(0, current - 1));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSlideIndex((current) => Math.min(slides.length - 1, current + 1));
    }
  };

  return (
    <ArtifactFrame
      ariaLabel={`Presentation preview: ${title}`}
      onKeyDown={onKeyDown}
      meta={
        <SlideStepper slideIndex={slideIndex} slideCount={slides.length} onChange={setSlideIndex} />
      }
      controls={
        active.notes ? (
          <Button
            type="button"
            variant={notesOpen ? 'secondary' : 'ghost'}
            size="sm"
            aria-label="Speaker notes"
            aria-expanded={notesOpen}
            onClick={toggleNotes}
          >
            <NotePen aria-hidden className="size-4" />
            <span className="hidden @sm:inline">Speaker notes</span>
            <span className="@sm:hidden">Notes</span>
            {notesOpen ? (
              <ChevronUp aria-hidden className="size-4" />
            ) : (
              <ChevronDown aria-hidden className="size-4" />
            )}
          </Button>
        ) : undefined
      }
      footer={
        active.notes && notesOpen ? (
          <p className="text-on-surface text-body-small max-h-36 overflow-y-auto whitespace-pre-wrap">
            {active.notes}
          </p>
        ) : undefined
      }
    >
      <SlideStage slide={active} bleed={bleed} />
    </ArtifactFrame>
  );
}

function useSlideDeck(downloadUrl: string) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [slideIndex, setSlideIndex] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    setSlideIndex(0);
    setNotesOpen(false);
    void fetchArtifactBytes(downloadUrl, MAX_PPTX_BYTES, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        setState({ kind: 'ready', deck: parseSlideDeck(bytes) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const tooLarge = error instanceof ArtifactTooLargeError;
        setState({ kind: 'error', reason: tooLarge ? 'too_large' : 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, [downloadUrl]);

  return {
    state,
    slideIndex,
    setSlideIndex,
    notesOpen,
    toggleNotes: () => {
      setNotesOpen((open) => !open);
    },
  };
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly deck: ParsedSlideDeck }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

interface SlideStepperProps {
  readonly slideIndex: number;
  readonly slideCount: number;
  readonly onChange: (index: number) => void;
}

function SlideStepper({ slideIndex, slideCount, onChange }: SlideStepperProps): JSX.Element {
  return (
    <>
      <IconButton
        label="Previous slide"
        variant="ghost"
        size="sm"
        disabled={slideIndex <= 0}
        onClick={() => {
          onChange(Math.max(0, slideIndex - 1));
        }}
      >
        <ChevronLeft aria-hidden className="size-4" />
      </IconButton>
      <span className="font-mono whitespace-nowrap tabular-nums">
        <span className="hidden @md:inline">Slide </span>
        {slideIndex + 1} / {slideCount}
      </span>
      <IconButton
        label="Next slide"
        variant="ghost"
        size="sm"
        disabled={slideIndex >= slideCount - 1}
        onClick={() => {
          onChange(Math.min(slideCount - 1, slideIndex + 1));
        }}
      >
        <ChevronRight aria-hidden className="size-4" />
      </IconButton>
    </>
  );
}

interface SlideStageProps {
  readonly slide: ParsedSlide;
  readonly bleed: boolean;
}

function SlideStage({ slide, bleed }: SlideStageProps): JSX.Element {
  return (
    <Surface
      tone="well"
      shape="none"
      className={
        bleed
          ? 'flex min-h-0 flex-1 items-center justify-center overflow-auto p-2 @2xl:p-5'
          : 'p-2 @md:p-3'
      }
    >
      <Surface
        tone="page"
        shape="small"
        elevation="raised"
        className="flex min-h-56 w-full max-w-4xl flex-col justify-start gap-3 overflow-y-auto p-4 @sm:aspect-video @md:p-6"
      >
        <h3 className="text-headline-small text-on-surface">{slide.title}</h3>
        {slide.blocks.length > 0 ? (
          <div className="flex flex-col gap-2">
            {slide.blocks.map((block, index) => (
              <SlideBlockView key={index} block={block} />
            ))}
          </div>
        ) : null}
      </Surface>
    </Surface>
  );
}

interface SlideBlockViewProps {
  readonly block: SlideBlock;
}

function SlideBlockView({ block }: SlideBlockViewProps): JSX.Element {
  if (block.kind === 'heading') {
    return <h4 className="text-title-medium text-on-surface">{block.text}</h4>;
  }
  if (block.kind === 'bullet') {
    const indent = block.level > 0 ? 'pl-6' : 'pl-3';
    return (
      <p className={`text-body-medium text-on-surface flex gap-2 ${indent}`}>
        <span aria-hidden className="text-on-surface-variant">
          •
        </span>
        <span className="min-w-0 flex-1">{block.text}</span>
      </p>
    );
  }
  return <p className="text-body-medium text-on-surface">{block.text}</p>;
}
