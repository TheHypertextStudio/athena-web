'use client';

/** Formatted reading-sheet preview for uploaded `.docx` Word documents. */
import {
  parseDocxDocument,
  type DocxBlock,
  type DocxRun,
  type ParsedDocxDocument,
} from '@docket/markdown-tree/office';
import { Surface } from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  ArtifactTooLargeError,
  fetchArtifactBytes,
} from './artifact-frame';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link DocxViewer}. */
export interface DocxViewerProps {
  /** Authorized download URL supplying the `.docx` archive bytes. */
  readonly downloadUrl: string;
  /** Accessible document title. */
  readonly title: string;
  /** Original filename for download fallbacks. */
  readonly fileName?: string | null | undefined;
}

const MAX_DOCX_BYTES = 15 * 1024 * 1024;

/** Render an uploaded Word document with headings, styled paragraphs, lists, and tables. */
export function DocxViewer({ downloadUrl, title, fileName }: DocxViewerProps): JSX.Element {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const { bleed } = useViewerHost();

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    void fetchArtifactBytes(downloadUrl, MAX_DOCX_BYTES, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        setState({ kind: 'ready', doc: parseDocxDocument(bytes) });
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

  if (state.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (state.kind === 'error') {
    const message =
      state.reason === 'too_large'
        ? 'This document is too large to preview here.'
        : 'Could not preview this document.';
    return <ArtifactFallback title={message} downloadUrl={downloadUrl} fileName={fileName} />;
  }
  const { blocks } = state.doc;
  return (
    <ArtifactFrame ariaLabel={`Document preview: ${title}`}>
      <Surface
        tone="page"
        shape="none"
        className={
          bleed
            ? 'min-h-0 flex-1 overflow-y-auto px-4 py-4 @2xl:px-8 @2xl:py-5'
            : 'max-h-[78dvh] overflow-y-auto px-4 py-4 @lg:px-6'
        }
      >
        {blocks.length === 0 ? (
          <p className="text-on-surface-variant text-body-medium">
            No readable text was found in this document.
          </p>
        ) : (
          <article className="mx-auto flex max-w-[var(--reading-measure)] flex-col gap-4">
            {blocks.map((block, index) => (
              <DocxBlockView key={index} block={block} />
            ))}
          </article>
        )}
      </Surface>
    </ArtifactFrame>
  );
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly doc: ParsedDocxDocument }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

interface DocxBlockViewProps {
  readonly block: DocxBlock;
}

function DocxBlockView({ block }: DocxBlockViewProps): JSX.Element {
  switch (block.kind) {
    case 'heading':
      if (block.level === 1) {
        return <h3 className="text-headline-small text-on-surface pt-2">{block.text}</h3>;
      }
      if (block.level === 2) {
        return <h4 className="text-title-medium text-on-surface pt-1">{block.text}</h4>;
      }
      return <h5 className="text-title-small text-on-surface">{block.text}</h5>;
    case 'paragraph':
      return (
        <p className="text-body-medium text-on-surface">
          {block.runs.map((run, index) => (
            <DocxRunView key={index} run={run} />
          ))}
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      const listClass = block.ordered ? 'list-decimal' : 'list-disc';
      return (
        <Tag className={`text-body-medium text-on-surface flex flex-col gap-1 pl-6 ${listClass}`}>
          {block.items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </Tag>
      );
    }
    case 'table': {
      const [header, ...body] = block.rows;
      return (
        <Surface tone="well" shape="small" className="overflow-x-auto">
          <table className="text-body-small w-full border-collapse text-left">
            {header ? (
              <thead className="bg-surface-container">
                <tr>
                  {header.map((cell, colIndex) => (
                    <th
                      key={colIndex}
                      className="text-on-surface text-label-large px-3 py-2 whitespace-nowrap"
                    >
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex} className="even:bg-surface-container-low">
                  {row.map((cell, colIndex) => (
                    <td key={colIndex} className="text-on-surface px-3 py-2 align-top">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Surface>
      );
    }
  }
}

interface DocxRunViewProps {
  readonly run: DocxRun;
}

function DocxRunView({ run }: DocxRunViewProps): JSX.Element {
  if (run.bold && run.italic) {
    return (
      <strong>
        <em>{run.text}</em>
      </strong>
    );
  }
  if (run.bold) return <strong>{run.text}</strong>;
  if (run.italic) return <em>{run.text}</em>;
  return <>{run.text}</>;
}
