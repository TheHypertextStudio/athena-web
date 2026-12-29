'use client';

/** 16:9 structured slide-deck preview for uploaded `.pptx` presentations. */
import {
  parseSlideDeck,
  type ParsedSlide,
  type ParsedSlideDeck,
  type SlideBlock,
} from '@docket/markdown-tree/office';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from '@docket/ui/icons';
import { Button, IconButton, Surface } from '@docket/ui/primitives';
import { type JSX, type KeyboardEvent, useEffect, useState } from 'react';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  fetchArtifactBytes,
} from './artifact-frame';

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
        <span>
          PPTX · Slide {slideIndex + 1} / {slides.length}
        </span>
      }
      controls={
        <SlideControls
          slideIndex={slideIndex}
          slideCount={slides.length}
          onChange={setSlideIndex}
        />
      }
      footer={
        <SlideFooter
          slides={slides}
          slideIndex={slideIndex}
          notes={active.notes}
          notesOpen={notesOpen}
          onSelect={setSlideIndex}
          onToggleNotes={toggleNotes}
        />
      }
    >
      <SlideStage slide={active} />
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
        const tooLarge = error instanceof Error && error.message === 'artifact_too_large';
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

interface SlideControlsProps {
  readonly slideIndex: number;
  readonly slideCount: number;
  readonly onChange: (index: number) => void;
}

function SlideControls({ slideIndex, slideCount, onChange }: SlideControlsProps): JSX.Element {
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

interface SlideFooterProps {
  readonly slides: readonly ParsedSlide[];
  readonly slideIndex: number;
  readonly notes: string | null;
  readonly notesOpen: boolean;
  readonly onSelect: (index: number) => void;
  readonly onToggleNotes: () => void;
}

function SlideFooter({
  slides,
  slideIndex,
  notes,
  notesOpen,
  onSelect,
  onToggleNotes,
}: SlideFooterProps): JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      {slides.length > 1 ? (
        <div className="flex gap-1 overflow-x-auto pb-0.5" aria-label="Slide selector">
          {slides.map((slide, index) => (
            <Button
              key={slide.index}
              type="button"
              variant={index === slideIndex ? 'secondary' : 'ghost'}
              size="sm"
              className="shrink-0 font-mono tabular-nums"
              aria-current={index === slideIndex ? 'true' : undefined}
              aria-label={`Go to slide ${index + 1}`}
              onClick={() => {
                onSelect(index);
              }}
            >
              {index + 1}
            </Button>
          ))}
        </div>
      ) : null}
      {notes ? (
        <div className="flex flex-col gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            aria-expanded={notesOpen}
            onClick={onToggleNotes}
          >
            {notesOpen ? (
              <ChevronUp aria-hidden className="size-4" />
            ) : (
              <ChevronDown aria-hidden className="size-4" />
            )}
            Speaker notes
          </Button>
          {notesOpen ? (
            <Surface
              tone="well"
              shape="small"
              pad="tight"
              className="text-on-surface text-body-small whitespace-pre-wrap"
            >
              {notes}
            </Surface>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface SlideStageProps {
  readonly slide: ParsedSlide;
}

function SlideStage({ slide }: SlideStageProps): JSX.Element {
  return (
    <Surface tone="well" className="p-3 sm:p-4">
      <Surface
        tone="page"
        shape="small"
        elevation="raised"
        className="flex min-h-56 w-full flex-col justify-start gap-3 overflow-y-auto p-5 sm:aspect-video sm:p-8"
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
