'use client';

/**
 * `@docket/ui` — text diff supporting inline document-style and unified line-by-line views.
 */
import * as React from 'react';
import { useState } from 'react';

import { diffDocument, type DocumentDiffBlock } from '../../lib/document-diff';
import { diffLines, type DiffHunk, type DiffStats } from '../../lib/text-diff';
import { cn } from '../../lib/utils';
import { ControlGroup } from '../../primitives/control';
import { ExclusiveChoice, type ExclusiveChoiceItem } from '../../primitives/exclusive-choice';
import { Surface, surfaceToneColor, type SurfaceTone } from '../../primitives/surface';
import { CollapsedHunkRow, DiffLineRow } from './DiffLineRow';
import { type TextDiffStyle, useDefaultTextDiffStyle } from './DiffPreferencesContext';
import { DiffStatsBadge } from './DiffStatsBadge';
import { InlineTextDiffBody } from './InlineTextDiffBody';

const DIFF_STYLE_ITEMS: readonly ExclusiveChoiceItem[] = [
  { value: 'inline', label: 'Inline' },
  { value: 'unified', label: 'Lines', ariaLabel: 'Line-by-line' },
];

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
  /** Show the header bar with status, stats, and view toggle. Defaults to `true`. */
  readonly showHeader?: boolean | undefined;
  /** Copy shown when both sides are empty. Defaults to `"Not set"`. */
  readonly emptyLabel?: string | undefined;
  /** Number of unchanged context lines kept adjacent to edits. Defaults to `2`. */
  readonly contextLines?: number | undefined;
  /** Override the ambient default layout from {@link DiffPreferencesProvider}. */
  readonly defaultStyle?: TextDiffStyle | undefined;
  /** Show the per-diff `Inline` / `Lines` toggle in the header. Defaults to `true`. */
  readonly allowStyleToggle?: boolean | undefined;
  readonly className?: string | undefined;
}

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

interface DiffHeaderProps {
  readonly label: string | undefined;
  readonly stats: DiffStats;
  readonly truncatedExcerptOnly: boolean;
  readonly surfaceTone: SurfaceTone;
  readonly activeStyle: TextDiffStyle;
  readonly showToggle: boolean;
  readonly onStyleChange: (style: TextDiffStyle) => void;
}

function DiffHeader({
  label,
  stats,
  truncatedExcerptOnly,
  surfaceTone,
  activeStyle,
  showToggle,
  onStyleChange,
}: DiffHeaderProps): React.JSX.Element {
  return (
    <div
      className={cn(
        surfaceToneColor(headerTone(surfaceTone)),
        'flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5',
      )}
    >
      <span className="text-label-medium text-on-surface-variant truncate">
        {label ?? headerStatus(stats, truncatedExcerptOnly)}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        <DiffStatsBadge stats={stats} />
        {showToggle ? (
          <ControlGroup controlSize="xs">
            <ExclusiveChoice
              label="Diff view"
              value={activeStyle}
              items={DIFF_STYLE_ITEMS}
              onValueChange={(next) => {
                if (next === 'inline' || next === 'unified') {
                  onStyleChange(next);
                }
              }}
            />
          </ControlGroup>
        ) : null}
      </div>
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

interface DiffBodyContentProps {
  readonly activeStyle: TextDiffStyle;
  readonly hunks: readonly DiffHunk[];
  readonly documentBlocks: readonly DocumentDiffBlock[] | null;
  readonly markdown: boolean;
  readonly expandedIndices: ReadonlySet<number>;
  readonly onExpandIndex: (index: number) => void;
}

function DiffBodyContent({
  activeStyle,
  hunks,
  documentBlocks,
  markdown,
  expandedIndices,
  onExpandIndex,
}: DiffBodyContentProps): React.JSX.Element {
  if (activeStyle === 'inline' && documentBlocks) {
    return (
      <InlineTextDiffBody
        blocks={documentBlocks}
        markdown={markdown}
        expandedBlocks={expandedIndices}
        onExpandBlock={onExpandIndex}
      />
    );
  }
  return (
    <HunkList
      hunks={hunks}
      markdown={markdown}
      expandedHunks={expandedIndices}
      onExpandHunk={onExpandIndex}
    />
  );
}

function canToggleDiffStyle(
  allowStyleToggle: boolean,
  stats: DiffStats,
  truncatedExcerptOnly: boolean,
): boolean {
  return allowStyleToggle && stats.kind !== 'unchanged' && !truncatedExcerptOnly;
}

function computeTextDiffView(
  beforeText: string,
  afterText: string,
  activeStyle: TextDiffStyle,
  contextLines: number | undefined,
  allowStyleToggle: boolean,
): {
  readonly unifiedResult: ReturnType<typeof diffLines>;
  readonly documentBlocks: readonly DocumentDiffBlock[] | null;
  readonly showToggle: boolean;
} {
  const options = contextLines === undefined ? {} : { contextLines };
  const unifiedResult = diffLines(beforeText, afterText, options);
  const documentBlocks =
    activeStyle === 'inline' ? diffDocument(beforeText, afterText, options).blocks : null;
  return {
    unifiedResult,
    documentBlocks,
    showToggle: canToggleDiffStyle(
      allowStyleToggle,
      unifiedResult.stats,
      unifiedResult.truncatedExcerptOnly,
    ),
  };
}

/**
 * Renders a tonal text diff in either inline document style or unified line-by-line style, with a
 * local header toggle so any diff can be switched individually.
 */
export function TextDiff(props: TextDiffProps): React.JSX.Element {
  const contextDefault = useDefaultTextDiffStyle();
  const [overrideStyle, setOverrideStyle] = useState<TextDiffStyle | null>(null);
  const [expandedIndices, setExpandedIndices] = useState<ReadonlySet<number>>(() => new Set());
  const beforeText = props.from ?? '';
  const afterText = props.to ?? '';

  if (beforeText.length === 0 && afterText.length === 0) {
    return (
      <p className="text-body-medium text-on-surface-variant italic">
        {props.emptyLabel ?? 'Not set'}
      </p>
    );
  }

  const surfaceTone: SurfaceTone = props.surfaceTone ?? 'card';
  const markdown = props.markdown === true;
  const activeStyle: TextDiffStyle = overrideStyle ?? props.defaultStyle ?? contextDefault;
  const view = computeTextDiffView(
    beforeText,
    afterText,
    activeStyle,
    props.contextLines,
    props.allowStyleToggle !== false,
  );
  const expandIndex = (index: number): void => {
    setExpandedIndices((current) => new Set(current).add(index));
  };

  return (
    <Surface
      tone={surfaceTone}
      shape="small"
      pad="none"
      data-diff-style={activeStyle}
      className={cn('min-w-0 overflow-hidden', props.className)}
    >
      {props.showHeader === false ? null : (
        <DiffHeader
          label={props.label}
          stats={view.unifiedResult.stats}
          truncatedExcerptOnly={view.unifiedResult.truncatedExcerptOnly}
          surfaceTone={surfaceTone}
          activeStyle={activeStyle}
          showToggle={view.showToggle}
          onStyleChange={(next) => {
            setOverrideStyle(next);
            setExpandedIndices(new Set());
          }}
        />
      )}
      <DiffStatusNote
        truncatedExcerptOnly={view.unifiedResult.truncatedExcerptOnly}
        statsKind={view.unifiedResult.stats.kind}
      />
      <DiffBodyContent
        activeStyle={activeStyle}
        hunks={view.unifiedResult.hunks}
        documentBlocks={view.documentBlocks}
        markdown={markdown}
        expandedIndices={expandedIndices}
        onExpandIndex={expandIndex}
      />
    </Surface>
  );
}
