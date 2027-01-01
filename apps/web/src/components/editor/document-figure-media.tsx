'use client';

/** The picture inside a figure block, with its upload states and its full-size view. */
import { InlineBanner } from '@docket/ui/components';
import { FileImage } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button } from '@docket/ui/primitives';
import { type JSX, useEffect, useRef } from 'react';

import { ImageViewer, ZoomableImage } from '@/components/media/zoomable-image';

import type { DocumentFigureAttributes } from './document-figure-extension';

const FIGURE_IMAGE_CLASS = 'mx-auto block h-auto max-h-[70vh] max-w-full object-contain';

/** Props for {@link FigureMedia}. */
export interface FigureMediaProps {
  readonly attrs: DocumentFigureAttributes;
  /**
   * An author's first press selects the figure and a press on the selected picture opens it. A
   * reader's first press opens it.
   */
  readonly editable: boolean;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onRetry: () => void;
  readonly onRemove: () => void;
}

/** Render image bytes, pending progress, or recoverable upload failure. */
export function FigureMedia(props: FigureMediaProps): JSX.Element {
  const { attrs, onRetry, onRemove } = props;
  return (
    <div
      // Only an unfinished upload needs a backing; a finished picture is shown as itself.
      className={cn(
        'relative overflow-hidden rounded-xl',
        attrs.status === 'ready' ? '' : 'bg-surface-container',
      )}
      contentEditable={false}
    >
      <FigurePicture {...props} />
      {/* placeholder: the image itself, which exists only once its upload completes. */}
      {attrs.status === 'uploading' ? (
        <div
          role="status"
          className="bg-scrim/60 text-inverse-on-surface text-body-small absolute inset-0 flex items-center justify-center"
        >
          Uploading image…
        </div>
      ) : null}
      {attrs.status === 'failed' ? (
        <div className="absolute inset-x-2 bottom-2">
          <InlineBanner
            tone="critical"
            density="compact"
            title="Could not upload this image."
            action={{ label: 'Retry', onSelect: onRetry }}
          >
            <Button type="button" variant="ghost-destructive" size="sm" onClick={onRemove}>
              Remove
            </Button>
          </InlineBanner>
        </div>
      ) : null}
    </div>
  );
}

function FigurePicture({
  attrs,
  editable,
  selected,
  expanded,
  onExpandedChange,
}: FigureMediaProps): JSX.Element {
  // The editor can already hold this node selected before anyone has touched it, so the press
  // that opens the picture is the second one the author makes, not the first on a selected node.
  const pressed = useRef(false);
  useEffect(() => {
    if (!selected) pressed.current = false;
  }, [selected]);
  const source = attrs.previewSrc || attrs.src;
  const alt = attrs.decorative ? '' : attrs.alt;
  if (!source) {
    return (
      <div className="text-on-surface-variant flex min-h-36 items-center justify-center">
        <FileImage aria-hidden="true" className="size-8" />
      </div>
    );
  }
  if (!editable) {
    return (
      <ZoomableImage
        src={source}
        alt={alt}
        itemProp="contentUrl"
        className={FIGURE_IMAGE_CLASS}
        frameClassName="w-full"
      />
    );
  }
  return (
    <>
      <img
        src={source}
        alt={alt}
        itemProp="contentUrl"
        className={FIGURE_IMAGE_CLASS}
        onClick={() => {
          if (pressed.current) onExpandedChange(true);
          pressed.current = true;
        }}
      />
      <ImageViewer src={source} alt={alt} open={expanded} onOpenChange={onExpandedChange} />
    </>
  );
}
