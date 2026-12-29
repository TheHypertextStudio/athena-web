'use client';

/** Editor node view for uploaded video, audio, and downloadable file attachment blocks. */
import type { NodeViewProps } from '@tiptap/core';
import { NodeViewWrapper } from '@tiptap/react';
import { formatBytes } from '@docket/ui';
import { InlineBanner } from '@docket/ui/components';
import { Download, FileGeneric, FileVideo, Mic, Trash2 } from '@docket/ui/icons';
import { Button, Surface, Textarea } from '@docket/ui/primitives';
import {
  createContext,
  useContext,
  useRef,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';

import {
  readDocumentMediaAttributes,
  type DocumentMediaAttributes,
} from './document-media-extension';

/** Host upload actions for inline document-media blocks. */
export interface DocumentMediaActions {
  readonly retry: (uploadId: string) => void;
  readonly forget: (uploadId: string) => void;
  readonly replace: (position: number, file: File) => void;
}

/** Context bridging editor-owned upload handlers into portal-rendered media node views. */
export const DocumentMediaActionsContext = createContext<DocumentMediaActions | null>(null);

/** Render an inline video player, audio player, or downloadable file card inside prose. */
export function DocumentMediaNodeView({
  node,
  editor,
  selected,
  getPos,
  updateAttributes,
  deleteNode,
}: NodeViewProps): JSX.Element {
  const actions = useContext(DocumentMediaActionsContext);
  const attrs = readDocumentMediaAttributes(node.attrs);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const replaceRef = useRef<HTMLInputElement | null>(null);

  const focusNode = (): void => {
    const pos = getPos();
    if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
    wrapperRef.current?.focus();
  };
  const remove = (): void => {
    actions?.forget(attrs.uploadId);
    deleteNode();
  };
  const onClick = (event: MouseEvent<HTMLElement>): void => {
    if (
      editor.isEditable &&
      !(event.target instanceof Element && event.target.closest('button,a,input,audio,video'))
    ) {
      focusNode();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    focusNode();
  };

  return (
    <NodeViewWrapper
      as="figure"
      ref={wrapperRef}
      tabIndex={selected && editor.isEditable ? 0 : -1}
      data-docket-media="1"
      data-media-kind={attrs.kind}
      data-selected={selected ? 'true' : 'false'}
      data-upload-status={attrs.status}
      className="focus-visible:ring-primary data-[selected=true]:ring-primary relative my-4 max-w-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-offset-2 data-[selected=true]:ring-2"
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {selected && editor.isEditable ? (
        <MediaToolbar
          replaceRef={replaceRef}
          onRemove={remove}
          onReplace={(file) => {
            const pos = getPos();
            if (file && typeof pos === 'number') actions?.replace(pos, file);
          }}
        />
      ) : null}
      <MediaSurface
        attrs={attrs}
        onRetry={() => {
          actions?.retry(attrs.uploadId);
        }}
        onRemove={remove}
      />
      <MediaCaption
        caption={attrs.caption}
        editable={editor.isEditable}
        onChange={(caption) => {
          updateAttributes({ caption });
        }}
      />
    </NodeViewWrapper>
  );
}

interface MediaToolbarProps {
  readonly replaceRef: RefObject<HTMLInputElement | null>;
  readonly onRemove: () => void;
  readonly onReplace: (file: File | undefined) => void;
}

function MediaToolbar({ replaceRef, onRemove, onReplace }: MediaToolbarProps): JSX.Element {
  return (
    <Surface
      tone="floating"
      shape="medium"
      role="toolbar"
      aria-label="Media controls"
      contentEditable={false}
      className="absolute top-2 right-2 z-10 flex items-center gap-0.5 p-1"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          replaceRef.current?.click();
        }}
      >
        Replace
      </Button>
      <Button
        type="button"
        variant="ghost-destructive"
        size="sm"
        aria-label="Remove media"
        onClick={onRemove}
      >
        <Trash2 aria-hidden className="size-4" />
      </Button>
      <input
        ref={replaceRef}
        type="file"
        aria-label="Replace media file"
        className="sr-only"
        onChange={(event) => {
          onReplace(event.target.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
    </Surface>
  );
}

interface MediaCaptionProps {
  readonly caption: string;
  readonly editable: boolean;
  readonly onChange: (caption: string) => void;
}

function MediaCaption({ caption, editable, onChange }: MediaCaptionProps): JSX.Element | null {
  if (!editable && !caption) return null;
  return (
    <figcaption className="text-on-surface-variant text-body-medium px-1 pt-2">
      {editable ? (
        <Textarea
          variant="plain"
          rows={1}
          aria-label="Media caption"
          placeholder="Add a caption"
          value={caption}
          className="text-body-medium min-h-8 resize-y rounded-none border-transparent bg-transparent px-0 py-1"
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        caption
      )}
    </figcaption>
  );
}

interface MediaSurfaceProps {
  readonly attrs: DocumentMediaAttributes;
  readonly onRetry: () => void;
  readonly onRemove: () => void;
}

function MediaSurface({ attrs, onRetry, onRemove }: MediaSurfaceProps): JSX.Element {
  const Icon = attrs.kind === 'video' ? FileVideo : attrs.kind === 'audio' ? Mic : FileGeneric;
  const extension =
    /\.([a-z0-9]{1,8})$/i.exec(attrs.fileName)?.[1]?.toUpperCase() ?? attrs.kind.toUpperCase();
  return (
    <Surface tone="card" shape="medium" contentEditable={false} className="flex flex-col gap-2 p-3">
      {attrs.status === 'uploading' ? (
        <div
          role="status"
          className="text-on-surface-variant text-body-small flex items-center gap-2 py-2"
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          <span>Uploading {attrs.fileName}…</span>
        </div>
      ) : attrs.status === 'failed' ? (
        <InlineBanner
          tone="critical"
          density="compact"
          title={`Could not upload ${attrs.fileName}.`}
          action={{ label: 'Retry', onSelect: onRetry }}
        >
          <Button type="button" variant="ghost-destructive" size="sm" onClick={onRemove}>
            Remove
          </Button>
        </InlineBanner>
      ) : attrs.kind === 'video' ? (
        <video
          controls
          preload="metadata"
          src={attrs.src}
          aria-label={attrs.fileName}
          className="max-h-[60dvh] w-full rounded-md"
        />
      ) : attrs.kind === 'audio' ? (
        <div className="flex flex-col gap-2">
          <span className="text-on-surface text-title-small flex items-center gap-2">
            <Mic aria-hidden className="text-on-surface-variant size-4 shrink-0" />
            <span className="truncate">{attrs.fileName}</span>
          </span>
          <audio
            controls
            preload="metadata"
            src={attrs.src}
            aria-label={attrs.fileName}
            className="w-full"
          />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Icon aria-hidden className="text-on-surface-variant size-5 shrink-0" />
            <div className="min-w-0">
              <p className="text-on-surface text-title-small truncate">{attrs.fileName}</p>
              <p className="text-on-surface-variant text-label-medium font-mono tabular-nums">
                {extension} · {formatBytes(attrs.byteSize)}
              </p>
            </div>
          </div>
          <Button asChild variant="secondary" size="sm">
            <a href={attrs.src} download={attrs.fileName} data-native-navigation="">
              <Download aria-hidden className="size-4" />
              Download
            </a>
          </Button>
        </div>
      )}
    </Surface>
  );
}
