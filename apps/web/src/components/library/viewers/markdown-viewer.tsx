'use client';

/** Full-document Markdown preview with Rendered/Source toggle and copy inside ArtifactFrame. */
import { Check, Code, Copy, OpenBook } from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  ExclusiveChoice,
  Surface,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { useCopyFeedback } from '@/lib/use-copy-feedback';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  ArtifactTooLargeError,
  fetchArtifactBytes,
} from './artifact-frame';
import { useViewerHost } from './viewer-host-context';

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
  const { bleed } = useViewerHost();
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
  const statsLabel = `${lineCount} ${lineCount === 1 ? 'line' : 'lines'} · ${wordCount} ${wordCount === 1 ? 'word' : 'words'}`;
  return (
    <ArtifactFrame
      ariaLabel={`Markdown preview: ${title}`}
      meta={<MarkdownModeToggle mode={mode} onModeChange={setMode} />}
      controls={
        <span
          className={`text-on-surface-variant text-label-medium hidden font-mono tabular-nums ${
            bleed ? '@5xl:inline' : '@md:inline'
          }`}
        >
          {statsLabel}
        </span>
      }
      actions={
        <MarkdownCopyAction
          copyState={copyState}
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
      <MarkdownBody mode={mode} text={displayText} bleed={bleed} />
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

interface MarkdownCopyActionProps {
  readonly copyState: 'idle' | 'copied' | 'failed';
  readonly onCopy: () => void;
}

function MarkdownCopyAction({ copyState, onCopy }: MarkdownCopyActionProps): JSX.Element {
  const copyLabel = copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Retry' : 'Copy';
  const ariaLabel = copyState === 'copied' ? 'Copied Markdown source' : 'Copy Markdown source';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={ariaLabel}
          onClick={onCopy}
        >
          {copyState === 'copied' ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copyLabel === 'Copy' ? 'Copy Markdown source' : copyLabel}</TooltipContent>
    </Tooltip>
  );
}

interface MarkdownModeToggleProps {
  readonly mode: 'preview' | 'source';
  readonly onModeChange: (mode: 'preview' | 'source') => void;
}

function MarkdownModeToggle({ mode, onModeChange }: MarkdownModeToggleProps): JSX.Element {
  return (
    <ControlGroup controlSize="sm">
      <ExclusiveChoice
        label="Markdown view"
        value={mode}
        onValueChange={(next) => {
          onModeChange(next as 'preview' | 'source');
        }}
        items={[
          {
            value: 'preview',
            label: (
              <>
                <OpenBook aria-hidden className="size-3.5" />
                Preview
              </>
            ),
          },
          {
            value: 'source',
            label: (
              <>
                <Code aria-hidden className="size-3.5" />
                Source
              </>
            ),
          },
        ]}
      />
    </ControlGroup>
  );
}

interface MarkdownBodyProps {
  readonly mode: 'preview' | 'source';
  readonly text: string;
  readonly bleed: boolean;
}

function MarkdownBody({ mode, text, bleed }: MarkdownBodyProps): JSX.Element {
  if (text.trim().length === 0) {
    return (
      <Surface tone="page" shape="none" className="text-on-surface-variant text-body-medium p-4">
        This Markdown document is empty.
      </Surface>
    );
  }
  if (mode === 'source') {
    return (
      <Surface
        tone="page"
        shape="none"
        className={
          bleed
            ? 'min-h-0 flex-1 overflow-auto p-3.5 @2xl:px-6 @2xl:py-4'
            : 'max-h-[78dvh] overflow-auto p-3.5'
        }
      >
        <pre className="text-body-small text-on-surface m-0 font-mono break-words whitespace-pre-wrap">
          <code>{text}</code>
        </pre>
      </Surface>
    );
  }
  return (
    <Surface
      tone="page"
      shape="none"
      className={
        bleed
          ? 'min-h-0 flex-1 overflow-y-auto px-4 py-4 @2xl:px-8 @2xl:py-5'
          : 'max-h-[78dvh] overflow-y-auto px-4 py-4 @lg:px-6'
      }
    >
      <article className="mx-auto max-w-[var(--reading-measure)]">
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
        const tooLarge = error instanceof ArtifactTooLargeError;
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
