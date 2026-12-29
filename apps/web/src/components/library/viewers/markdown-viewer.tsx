'use client';

/** Full-document Markdown preview with Rendered/Source toggle and copy inside ArtifactFrame. */
import { Button, Surface } from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { useCopyFeedback } from '@/lib/use-copy-feedback';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  fetchArtifactBytes,
} from './artifact-frame';

/** Props for {@link MarkdownViewer}. */
export interface MarkdownViewerProps {
  /** Authorized download URL supplying the full Markdown bytes. */
  readonly downloadUrl: string;
  /** Accessible document title. */
  readonly title: string;
  /** Original filename for download fallbacks and format detection. */
  readonly fileName?: string | null | undefined;
}

const MAX_MARKDOWN_BYTES = 5 * 1024 * 1024;
const MAX_MARKDOWN_CHARS = 250_000;
const MARKDOWN_MIMES = new Set(['text/markdown', 'text/x-markdown']);
const MARKDOWN_EXT_RE = /\.(?:md|markdown|mdx)$/i;

/** Identify Markdown uploads by MIME type or filename extension. */
export function isMarkdownFile(mimeType: string, fileName: string): boolean {
  return MARKDOWN_MIMES.has(mimeType.trim().toLowerCase()) || MARKDOWN_EXT_RE.test(fileName.trim());
}

/** Render an uploaded Markdown document inside the shared Library ArtifactFrame. */
export function MarkdownViewer({ downloadUrl, title, fileName }: MarkdownViewerProps): JSX.Element {
  const state = useMarkdownSource(downloadUrl);
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const {
    state: copyState,
    announcement,
    copyText,
  } = useCopyFeedback({
    copiedMessage: 'Markdown source copied.',
    failedMessage: 'Could not copy Markdown source. Try again.',
  });

  if (state.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (state.kind === 'error') {
    const message =
      state.reason === 'too_large'
        ? 'This Markdown document is too large to preview here.'
        : 'Could not preview this Markdown document.';
    return <ArtifactFallback title={message} downloadUrl={downloadUrl} fileName={fileName} />;
  }

  const { fullText, displayText, lineCount, wordCount, truncated } = state.doc;
  return (
    <ArtifactFrame
      ariaLabel={`Markdown preview: ${title}`}
      meta={
        <span>
          MD · {lineCount} {lineCount === 1 ? 'line' : 'lines'} · {wordCount}{' '}
          {wordCount === 1 ? 'word' : 'words'}
        </span>
      }
      controls={
        <MarkdownControls
          mode={mode}
          copyState={copyState}
          onModeChange={setMode}
          onCopy={() => {
            void copyText(fullText);
          }}
        />
      }
      footer={
        truncated ? (
          <span>
            Showing the first {MAX_MARKDOWN_CHARS.toLocaleString('en-US')} of{' '}
            {fullText.length.toLocaleString('en-US')} characters. Download for the full file.
          </span>
        ) : undefined
      }
    >
      <MarkdownBody mode={mode} text={displayText} />
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
    </ArtifactFrame>
  );
}

interface ParsedMarkdownDoc {
  readonly fullText: string;
  readonly displayText: string;
  readonly lineCount: number;
  readonly wordCount: number;
  readonly truncated: boolean;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly doc: ParsedMarkdownDoc }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

interface MarkdownControlsProps {
  readonly mode: 'preview' | 'source';
  readonly copyState: 'idle' | 'copied' | 'failed';
  readonly onModeChange: (mode: 'preview' | 'source') => void;
  readonly onCopy: () => void;
}

function MarkdownControls({
  mode,
  copyState,
  onModeChange,
  onCopy,
}: MarkdownControlsProps): JSX.Element {
  return (
    <>
      <Button
        type="button"
        variant={mode === 'preview' ? 'secondary' : 'ghost'}
        size="sm"
        aria-pressed={mode === 'preview'}
        onClick={() => {
          onModeChange('preview');
        }}
      >
        Preview
      </Button>
      <Button
        type="button"
        variant={mode === 'source' ? 'secondary' : 'ghost'}
        size="sm"
        aria-pressed={mode === 'source'}
        onClick={() => {
          onModeChange('source');
        }}
      >
        Source
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Copy Markdown source"
        onClick={onCopy}
      >
        {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Retry' : 'Copy'}
      </Button>
    </>
  );
}

interface MarkdownBodyProps {
  readonly mode: 'preview' | 'source';
  readonly text: string;
}

function MarkdownBody({ mode, text }: MarkdownBodyProps): JSX.Element {
  if (text.trim().length === 0) {
    return (
      <Surface tone="page" className="text-on-surface-variant text-body-medium p-6">
        This Markdown document is empty.
      </Surface>
    );
  }
  if (mode === 'source') {
    return (
      <Surface tone="page" className="max-h-[75dvh] overflow-auto p-4">
        <pre className="text-body-small text-on-surface m-0 font-mono break-words whitespace-pre-wrap">
          <code>{text}</code>
        </pre>
      </Surface>
    );
  }
  return (
    <Surface tone="page" className="max-h-[75dvh] overflow-y-auto px-5 py-6 sm:px-8">
      <article className="mx-auto max-w-[75ch]">
        <StaticMarkdown value={text} />
      </article>
    </Surface>
  );
}

function useMarkdownSource(downloadUrl: string): LoadState {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    void fetchArtifactBytes(downloadUrl, MAX_MARKDOWN_BYTES, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        setState({ kind: 'ready', doc: decodeMarkdownDoc(bytes) });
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

  return state;
}

function decodeMarkdownDoc(bytes: Uint8Array): ParsedMarkdownDoc {
  const fullText = new TextDecoder('utf-8')
    .decode(bytes)
    .replaceAll('\0', '')
    .replaceAll('\r\n', '\n');
  const trimmed = fullText.trim();
  const truncated = fullText.length > MAX_MARKDOWN_CHARS;
  return {
    fullText,
    displayText: truncated ? fullText.slice(0, MAX_MARKDOWN_CHARS) : fullText,
    lineCount: fullText === '' ? 0 : fullText.split('\n').length,
    wordCount: trimmed === '' ? 0 : trimmed.split(/\s+/).length,
    truncated,
  };
}
