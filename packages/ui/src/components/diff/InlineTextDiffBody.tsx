'use client';

/**
 * `@docket/ui` — document-style (inline) renderer for {@link diffDocument} blocks.
 */
import type * as React from 'react';

import type { DocumentDiffBlock } from '../../lib/document-diff';
import type { DiffLine, WordDiffToken } from '../../lib/text-diff';
import { cn } from '../../lib/utils';
import { surfaceToneColor } from '../../primitives/surface';
import { CollapsedHunkRow, DiffLineRow } from './DiffLineRow';

const HEADING_PATTERN = /^(#{1,6}\s+)(.*)$/;

interface ContextBlockProps {
  readonly lines: readonly string[];
  readonly markdown: boolean;
}

function ContextLinesBlock({ lines, markdown }: ContextBlockProps): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3">
      {lines.map((line, index) => {
        const heading = markdown ? HEADING_PATTERN.exec(line) : null;
        if (heading?.[1] && heading[2]) {
          return (
            <p
              key={index}
              className="text-body-medium font-emphasis text-on-surface-variant min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap"
            >
              <span aria-hidden="true" className="font-mono opacity-50">
                {heading[1]}
              </span>
              {heading[2]}
            </p>
          );
        }
        return (
          <p
            key={index}
            className="text-body-medium text-on-surface-variant min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap"
          >
            {line.length > 0 ? line : '\u00A0'}
          </p>
        );
      })}
    </div>
  );
}

interface InlineTokenRunProps {
  readonly tokens: readonly WordDiffToken[];
  readonly headingPrefix: string | undefined;
  readonly markdown: boolean;
}

function InlineTokenRun({
  tokens,
  headingPrefix,
  markdown,
}: InlineTokenRunProps): React.JSX.Element {
  const showHeading = markdown && headingPrefix !== undefined;
  return (
    <p
      data-diff-block="inline"
      className={cn(
        'text-body-medium text-on-surface min-w-0 px-3 [overflow-wrap:anywhere] whitespace-pre-wrap',
        showHeading && 'font-emphasis',
      )}
    >
      {showHeading ? (
        <span aria-hidden="true" className="font-mono opacity-50">
          {headingPrefix}
        </span>
      ) : null}
      {tokens.map((token, index) => {
        if (token.kind === 'removed') {
          return (
            <del
              key={index}
              className="bg-diff-removed-container text-diff-on-removed-container rounded-corner-xs px-0.5 line-through"
            >
              {token.text}
            </del>
          );
        }
        if (token.kind === 'added') {
          return (
            <ins
              key={index}
              className="bg-diff-added-container text-diff-on-added-container rounded-corner-xs px-0.5 no-underline"
            >
              {token.text}
            </ins>
          );
        }
        return <span key={index}>{token.text}</span>;
      })}
    </p>
  );
}

interface SolidLinesBlockProps {
  readonly kind: 'added' | 'removed';
  readonly lines: readonly string[];
  readonly markdown: boolean;
}

function renderSolidLineText(line: string, markdown: boolean): React.ReactNode {
  if (line.length === 0) return '\u00A0';
  const heading = markdown ? HEADING_PATTERN.exec(line) : null;
  if (heading?.[1] && heading[2]) {
    return (
      <span className="font-emphasis">
        <span aria-hidden="true" className="font-mono opacity-50">
          {heading[1]}
        </span>
        {heading[2]}
      </span>
    );
  }
  return line;
}

function SolidLinesBlock({ kind, lines, markdown }: SolidLinesBlockProps): React.JSX.Element {
  const isRemoved = kind === 'removed';
  return (
    <div
      data-diff-block={kind}
      className={cn(
        'text-body-medium rounded-corner-sm mx-2 flex min-w-0 flex-col gap-0.5 px-2.5 py-1.5 [overflow-wrap:anywhere] whitespace-pre-wrap',
        isRemoved
          ? 'bg-diff-removed-container text-diff-on-removed-container'
          : 'bg-diff-added-container text-diff-on-added-container',
      )}
    >
      {lines.map((line, index) =>
        isRemoved ? (
          <del key={index} className="line-through">
            {renderSolidLineText(line, markdown)}
          </del>
        ) : (
          <ins key={index} className="no-underline">
            {renderSolidLineText(line, markdown)}
          </ins>
        ),
      )}
    </div>
  );
}

interface CodeDiffBlockProps {
  readonly lines: readonly DiffLine[];
}

function CodeDiffBlock({ lines }: CodeDiffBlockProps): React.JSX.Element {
  return (
    <div
      data-diff-block="code"
      className={cn(
        surfaceToneColor('well'),
        'rounded-corner-sm mx-2 flex min-w-0 flex-col overflow-x-auto py-1',
      )}
    >
      {lines.map((line, index) => (
        <DiffLineRow key={index} line={line} markdown={false} monospace />
      ))}
    </div>
  );
}

/** Props for {@link InlineTextDiffBody}. */
export interface InlineTextDiffBodyProps {
  /** Document diff blocks returned by {@link diffDocument}. */
  readonly blocks: readonly DocumentDiffBlock[];
  /** Enable subtle Markdown heading styling on prose blocks. */
  readonly markdown: boolean;
  /** Indices of collapsed context blocks currently expanded. */
  readonly expandedBlocks: ReadonlySet<number>;
  /** Callback fired to expand one collapsed context block. */
  readonly onExpandBlock: (index: number) => void;
}

/** Renders prose edits inline with strikethrough and highlights while keeping code blocks unified. */
export function InlineTextDiffBody({
  blocks,
  markdown,
  expandedBlocks,
  onExpandBlock,
}: InlineTextDiffBodyProps): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-2">
      {blocks.map((block, index) => {
        if (block.kind === 'context') {
          return <ContextLinesBlock key={index} lines={block.lines} markdown={markdown} />;
        }
        if (block.kind === 'collapsed') {
          return (
            <CollapsedHunkRow
              key={index}
              lines={block.lines}
              markdown={markdown}
              expanded={expandedBlocks.has(index)}
              onExpand={() => {
                onExpandBlock(index);
              }}
            />
          );
        }
        if (block.kind === 'inline') {
          return (
            <InlineTokenRun
              key={index}
              tokens={block.tokens}
              headingPrefix={block.headingPrefix}
              markdown={markdown}
            />
          );
        }
        if (block.kind === 'code') {
          return <CodeDiffBlock key={index} lines={block.lines} />;
        }
        return (
          <SolidLinesBlock key={index} kind={block.kind} lines={block.lines} markdown={markdown} />
        );
      })}
    </div>
  );
}
