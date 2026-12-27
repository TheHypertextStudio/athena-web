'use client';

/**
 * `@docket/ui` — shared unified diff line row and expandable collapsed-context row.
 */
import * as React from 'react';

import type { DiffLine, WordDiffToken } from '../../lib/text-diff';
import { cn } from '../../lib/utils';
import { Button } from '../../primitives/button';
import { surfaceToneColor } from '../../primitives/surface';

const HEADING_PATTERN = /^(#{1,6})(\s+)(.*)$/;

interface DiffSegmentsProps {
  readonly line: DiffLine;
  readonly markdown: boolean;
}

function renderHeadingSegments(line: DiffLine, text: string): React.JSX.Element | null {
  const match = HEADING_PATTERN.exec(text);
  if (!match) return null;
  const [, hashes, space, title] = match;
  if (!title) return null;
  const wrapHighlight = line.kind === 'added' || line.kind === 'removed';
  return (
    <span className="font-emphasis">
      <span aria-hidden="true" className="font-mono opacity-50">
        {hashes}
        {space}
      </span>
      <span
        className={cn(
          wrapHighlight && line.kind === 'added' && 'bg-diff-added-emphasis rounded-corner-xs',
          wrapHighlight && line.kind === 'removed' && 'bg-diff-removed-emphasis rounded-corner-xs',
        )}
      >
        {title}
      </span>
    </span>
  );
}

interface SegmentTokenProps {
  readonly token: WordDiffToken;
  readonly lineKind: DiffLine['kind'];
}

function SegmentToken({ token, lineKind }: SegmentTokenProps): React.JSX.Element {
  if (token.kind === 'removed' && lineKind === 'removed') {
    return (
      <del className="bg-diff-removed-emphasis rounded-corner-xs px-0.5 no-underline">
        {token.text}
      </del>
    );
  }
  if (token.kind === 'added' && lineKind === 'added') {
    return (
      <ins className="bg-diff-added-emphasis rounded-corner-xs px-0.5 no-underline">
        {token.text}
      </ins>
    );
  }
  return <>{token.text}</>;
}

function DiffSegments({ line, markdown }: DiffSegmentsProps): React.JSX.Element {
  if (line.segments.length === 0) {
    return <span aria-hidden="true">{'\u00A0'}</span>;
  }
  if (markdown && line.segments.length === 1) {
    const only = line.segments[0];
    if (only) {
      const heading = renderHeadingSegments(line, only.text);
      if (heading) return heading;
    }
  }
  return (
    <>
      {line.segments.map((token, index) => (
        <SegmentToken key={index} token={token} lineKind={line.kind} />
      ))}
    </>
  );
}

/** Props for {@link DiffLineRow}. */
export interface DiffLineRowProps {
  /** Line data with intra-line word highlight segments. */
  readonly line: DiffLine;
  /** Enable subtle styling for Markdown headings when the line is uniform. */
  readonly markdown: boolean;
  /** Render the line in monospace (used for fenced code blocks). */
  readonly monospace?: boolean | undefined;
}

const LINE_ROW_STYLE: Record<DiffLine['kind'], string> = {
  added: 'bg-diff-added-container text-diff-on-added-container',
  removed: 'bg-diff-removed-container text-diff-on-removed-container',
  context: 'text-on-surface-variant',
};

const LINE_GUTTER_STYLE: Record<DiffLine['kind'], string> = {
  added: 'text-diff-on-added-container',
  removed: 'text-diff-on-removed-container',
  context: 'opacity-40',
};

const LINE_GUTTER_SYMBOL: Record<DiffLine['kind'], string> = {
  added: '+',
  removed: '−',
  context: ' ',
};

/** Renders one context, added, or removed line with a `−`/`+` gutter symbol. */
export function DiffLineRow({
  line,
  markdown,
  monospace = false,
}: DiffLineRowProps): React.JSX.Element {
  return (
    <div
      data-diff-line={line.kind}
      className={cn(
        'text-body-medium grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-1 px-2 py-0.5',
        monospace && 'font-mono',
        LINE_ROW_STYLE[line.kind],
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'text-label-medium text-center font-mono select-none',
          LINE_GUTTER_STYLE[line.kind],
        )}
      >
        {LINE_GUTTER_SYMBOL[line.kind]}
      </span>
      <span
        className={cn(
          'min-w-0',
          monospace ? 'whitespace-pre' : '[overflow-wrap:anywhere] whitespace-pre-wrap',
        )}
      >
        <DiffSegments line={line} markdown={markdown} />
      </span>
    </div>
  );
}

/** Props for {@link CollapsedHunkRow}. */
export interface CollapsedHunkRowProps {
  /** Hidden unchanged lines inside this collapsed run. */
  readonly lines: readonly string[];
  /** Whether the user has expanded this run. */
  readonly expanded: boolean;
  /** Enable Markdown heading styling once expanded. */
  readonly markdown: boolean;
  /** Callback fired when the user requests to show the hidden lines. */
  readonly onExpand: () => void;
}

/** Renders either a collapsible summary row or its expanded unchanged context lines. */
export function CollapsedHunkRow({
  lines,
  expanded,
  markdown,
  onExpand,
}: CollapsedHunkRowProps): React.JSX.Element {
  if (expanded) {
    return (
      <>
        {lines.map((text, index) => (
          <DiffLineRow
            key={index}
            markdown={markdown}
            line={{
              kind: 'context',
              text,
              segments: text.length > 0 ? [{ kind: 'equal', text }] : [],
            }}
          />
        ))}
      </>
    );
  }
  const count = lines.length;
  return (
    <div
      className={cn(
        surfaceToneColor('floating'),
        'grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-x-1 px-2 py-1',
      )}
    >
      <span
        aria-hidden="true"
        className="text-label-medium text-on-surface-variant text-center font-mono opacity-60"
      >
        ⋮
      </span>
      <Button
        type="button"
        variant="ghost"
        controlSize="xs"
        className="text-on-surface-variant -ml-2 h-auto min-h-6 w-fit justify-start px-2 py-0.5"
        onClick={onExpand}
      >
        Show {count} unchanged {count === 1 ? 'line' : 'lines'}
      </Button>
    </div>
  );
}
