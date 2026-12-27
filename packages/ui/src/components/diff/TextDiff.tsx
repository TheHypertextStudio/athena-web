'use client';

/**
 * `@docket/ui` — unified line-by-line diff with intra-line word highlights and collapsible context.
 */
import * as React from 'react';
import { useState } from 'react';

import {
  diffLines,
  type DiffHunk,
  type DiffLine,
  type DiffStats,
  type WordDiffToken,
} from '../../lib/text-diff';
import { cn } from '../../lib/utils';
import { Button } from '../../primitives/button';
import { Surface, surfaceToneColor, type SurfaceTone } from '../../primitives/surface';
import { DiffStatsBadge } from './DiffStatsBadge';

/** Props for {@link TextDiff}. */
export interface TextDiffProps {
  /** Earlier text, or `null` when newly added. */
  readonly from: string | null;
  /** New text, or `null` when cleared. */
  readonly to: string | null;
  /** Optional label shown in the diff header. */
  readonly label?: string | undefined;
  /** Tonal step for the enclosing surface. Defaults to `card`. */
  readonly surfaceTone?: SurfaceTone | undefined;
  /** Enable subtle styling for Markdown headings when lines are uniform. */
  readonly markdown?: boolean | undefined;
  /** Show the header bar with status and stats. Defaults to `true`. */
  readonly showHeader?: boolean | undefined;
  /** Copy shown when both sides are empty. Defaults to `"Not set"`. */
  readonly emptyLabel?: string | undefined;
  /** Number of unchanged context lines kept adjacent to edits. Defaults to `2`. */
  readonly contextLines?: number | undefined;
  readonly className?: string | undefined;
}

const HEADING_PATTERN = /^(#{1,6})(\s+)(.*)$/;

function headerStatus(stats: DiffStats, truncatedExcerptOnly: boolean): string {
  if (truncatedExcerptOnly) return 'Excerpt unchanged';
  if (stats.kind === 'added') return 'Added';
  if (stats.kind === 'removed') return 'Cleared';
  if (stats.kind === 'unchanged') return 'No text change';
  return 'Changes';
}

function headerTone(surfaceTone: SurfaceTone): SurfaceTone {
  return surfaceTone === 'well' ? 'card' : 'floating';
}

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

interface DiffLineRowProps {
  readonly line: DiffLine;
  readonly markdown: boolean;
}

function DiffLineRow({ line, markdown }: DiffLineRowProps): React.JSX.Element {
  const isAdded = line.kind === 'added';
  const isRemoved = line.kind === 'removed';
  return (
    <div
      data-diff-line={line.kind}
      className={cn(
        'text-body-medium grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-1 px-2 py-0.5',
        isAdded && 'bg-diff-added-container text-diff-on-added-container',
        isRemoved && 'bg-diff-removed-container text-diff-on-removed-container',
        !isAdded && !isRemoved && 'text-on-surface-variant',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'text-label-medium text-center font-mono select-none',
          isAdded && 'text-diff-on-added-container',
          isRemoved && 'text-diff-on-removed-container',
          !isAdded && !isRemoved && 'opacity-40',
        )}
      >
        {isAdded ? '+' : isRemoved ? '−' : ' '}
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
        <DiffSegments line={line} markdown={markdown} />
      </span>
    </div>
  );
}

interface CollapsedHunkRowProps {
  readonly lines: readonly string[];
  readonly expanded: boolean;
  readonly markdown: boolean;
  readonly onExpand: () => void;
}

function CollapsedHunkRow({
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

interface DiffHeaderProps {
  readonly label: string | undefined;
  readonly stats: DiffStats;
  readonly truncatedExcerptOnly: boolean;
  readonly surfaceTone: SurfaceTone;
}

function DiffHeader({
  label,
  stats,
  truncatedExcerptOnly,
  surfaceTone,
}: DiffHeaderProps): React.JSX.Element {
  return (
    <div
      className={cn(
        surfaceToneColor(headerTone(surfaceTone)),
        'flex min-w-0 items-center justify-between gap-2 px-3 py-1.5',
      )}
    >
      <span className="text-label-medium text-on-surface-variant truncate">
        {label ?? headerStatus(stats, truncatedExcerptOnly)}
      </span>
      <DiffStatsBadge stats={stats} />
    </div>
  );
}

interface HunkListProps {
  readonly hunks: readonly DiffHunk[];
  readonly markdown: boolean;
  readonly expandedHunks: ReadonlySet<number>;
  readonly onExpandHunk: (index: number) => void;
}

function HunkList({
  hunks,
  markdown,
  expandedHunks,
  onExpandHunk,
}: HunkListProps): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col py-1">
      {hunks.map((hunk, index) =>
        hunk.kind === 'lines' ? (
          <React.Fragment key={index}>
            {hunk.lines.map((line, lineIndex) => (
              <DiffLineRow key={lineIndex} line={line} markdown={markdown} />
            ))}
          </React.Fragment>
        ) : (
          <CollapsedHunkRow
            key={index}
            lines={hunk.lines}
            markdown={markdown}
            expanded={expandedHunks.has(index)}
            onExpand={() => {
              onExpandHunk(index);
            }}
          />
        ),
      )}
    </div>
  );
}

interface DiffStatusNoteProps {
  readonly truncatedExcerptOnly: boolean;
  readonly statsKind: DiffStats['kind'];
}

function DiffStatusNote({
  truncatedExcerptOnly,
  statsKind,
}: DiffStatusNoteProps): React.JSX.Element | null {
  if (truncatedExcerptOnly) {
    return (
      <p className="text-body-small text-on-surface-variant px-3 pt-2">
        Changed beyond the recorded excerpt.
      </p>
    );
  }
  if (statsKind === 'unchanged') {
    return (
      <p className="text-body-small text-on-surface-variant px-3 pt-2">
        Formatting or whitespace changed.
      </p>
    );
  }
  return null;
}

/**
 * Renders a unified, tonal line diff with intra-line word highlights and expandable unchanged runs.
 */
export function TextDiff({
  from,
  to,
  label,
  surfaceTone = 'card',
  markdown = false,
  showHeader = true,
  emptyLabel = 'Not set',
  contextLines,
  className,
}: TextDiffProps): React.JSX.Element {
  const [expandedHunks, setExpandedHunks] = useState<ReadonlySet<number>>(() => new Set());
  const beforeText = from ?? '';
  const afterText = to ?? '';

  if (beforeText.length === 0 && afterText.length === 0) {
    return <p className="text-body-medium text-on-surface-variant italic">{emptyLabel}</p>;
  }

  const result = diffLines(
    beforeText,
    afterText,
    contextLines === undefined ? {} : { contextLines },
  );

  const expandHunk = (index: number): void => {
    setExpandedHunks((current) => {
      const next = new Set(current);
      next.add(index);
      return next;
    });
  };

  return (
    <Surface
      tone={surfaceTone}
      shape="small"
      pad="none"
      className={cn('min-w-0 overflow-hidden', className)}
    >
      {showHeader ? (
        <DiffHeader
          label={label}
          stats={result.stats}
          truncatedExcerptOnly={result.truncatedExcerptOnly}
          surfaceTone={surfaceTone}
        />
      ) : null}
      <DiffStatusNote
        truncatedExcerptOnly={result.truncatedExcerptOnly}
        statsKind={result.stats.kind}
      />
      <HunkList
        hunks={result.hunks}
        markdown={markdown}
        expandedHunks={expandedHunks}
        onExpandHunk={expandHunk}
      />
    </Surface>
  );
}
