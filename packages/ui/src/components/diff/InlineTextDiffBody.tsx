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

function headingTypeClass(prefix: string): string {
  const hashCount = prefix.trimEnd().length;
  return hashCount <= 2 ? 'text-title-medium-emphasized' : 'text-title-small-emphasized';
}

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
              className={cn(
                headingTypeClass(heading[1]),
                'text-on-surface-variant min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap',
              )}
            >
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

interface InlineTokenSpanProps {
  readonly token: WordDiffToken;
  readonly adjacentChange: boolean;
}

function InlineTokenSpan({ token, adjacentChange }: InlineTokenSpanProps): React.JSX.Element {
  if (token.kind === 'removed') {
    return (
      <del
        className={cn(
          'bg-diff-removed-container text-diff-on-removed-container rounded-corner-xs decoration-diff-on-removed-container/55 box-decoration-clone px-1 line-through',
          adjacentChange && 'mr-1',
        )}
      >
        {token.text}
      </del>
    );
  }
  if (token.kind === 'added') {
    return (
      <ins
        className={cn(
          'bg-diff-added-container text-diff-on-added-container rounded-corner-xs box-decoration-clone px-1 no-underline',
          adjacentChange && 'mr-1',
        )}
      >
        {token.text}
      </ins>
    );
  }
  return <span>{token.text}</span>;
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
        showHeading ? headingTypeClass(headingPrefix) : 'text-body-large',
        'text-on-surface min-w-0 px-3 [overflow-wrap:anywhere] whitespace-pre-wrap',
      )}
    >
      {tokens.map((token, index) => {
        const next = tokens[index + 1];
        const adjacentChange =
          token.kind !== 'equal' &&
          next !== undefined &&
          next.kind !== 'equal' &&
          next.kind !== token.kind;
        return <InlineTokenSpan key={index} token={token} adjacentChange={adjacentChange} />;
      })}
    </p>
  );
}

interface SolidLinesBlockProps {
  readonly kind: 'added' | 'removed';
  readonly lines: readonly string[];
  readonly markdown: boolean;
  readonly joined?: boolean | undefined;
}

function renderSolidLineText(line: string, markdown: boolean): React.ReactNode {
  if (line.length === 0) return '\u00A0';
  const heading = markdown ? HEADING_PATTERN.exec(line) : null;
  if (heading?.[1] && heading[2]) {
    return <span className={headingTypeClass(heading[1])}>{heading[2]}</span>;
  }
  return line;
}

function SolidLinesBlock({
  kind,
  lines,
  markdown,
  joined = false,
}: SolidLinesBlockProps): React.JSX.Element {
  const isRemoved = kind === 'removed';
  return (
    <div
      data-diff-block={kind}
      className={cn(
        'text-body-medium flex min-w-0 flex-col gap-0.5 px-3 py-2 [overflow-wrap:anywhere] whitespace-pre-wrap',
        !joined && 'rounded-corner-sm mx-2',
        isRemoved
          ? 'bg-diff-removed-container text-diff-on-removed-container'
          : 'bg-diff-added-container text-diff-on-added-container',
      )}
    >
      {lines.map((line, index) =>
        isRemoved ? (
          <del key={index} className="decoration-diff-on-removed-container/50 line-through">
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
  readonly language: string | undefined;
}

function CodeDiffBlock({ lines, language }: CodeDiffBlockProps): React.JSX.Element {
  return (
    <div
      data-diff-block="code"
      className={cn(
        surfaceToneColor('well'),
        'rounded-corner-sm mx-2 flex min-w-0 flex-col overflow-hidden',
      )}
    >
      {language ? (
        <div className="text-label-medium text-on-surface-variant px-3 pt-1.5 pb-1 font-mono">
          {language}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col overflow-x-auto py-1">
        {lines.map((line, index) => (
          <DiffLineRow key={index} line={line} markdown={false} monospace />
        ))}
      </div>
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

interface RenderBlockEntry {
  readonly key: number;
  readonly node: React.JSX.Element;
}

function renderDocumentBlocks(props: InlineTextDiffBodyProps): RenderBlockEntry[] {
  const entries: RenderBlockEntry[] = [];
  let index = 0;
  while (index < props.blocks.length) {
    const block = props.blocks[index];
    if (!block) break;
    const next = props.blocks[index + 1];
    if (block.kind === 'removed' && next?.kind === 'added') {
      entries.push({
        key: index,
        node: (
          <div
            data-diff-block="paired"
            className="rounded-corner-sm mx-2 flex min-w-0 flex-col overflow-hidden"
          >
            <SolidLinesBlock kind="removed" lines={block.lines} markdown={props.markdown} joined />
            <SolidLinesBlock kind="added" lines={next.lines} markdown={props.markdown} joined />
          </div>
        ),
      });
      index += 2;
      continue;
    }
    entries.push({ key: index, node: renderSingleBlock(block, index, props) });
    index += 1;
  }
  return entries;
}

function renderSingleBlock(
  block: DocumentDiffBlock,
  index: number,
  props: InlineTextDiffBodyProps,
): React.JSX.Element {
  if (block.kind === 'context') {
    return <ContextLinesBlock lines={block.lines} markdown={props.markdown} />;
  }
  if (block.kind === 'collapsed') {
    return (
      <CollapsedHunkRow
        lines={block.lines}
        markdown={props.markdown}
        expanded={props.expandedBlocks.has(index)}
        onExpand={() => {
          props.onExpandBlock(index);
        }}
      />
    );
  }
  if (block.kind === 'inline') {
    return (
      <InlineTokenRun
        tokens={block.tokens}
        headingPrefix={block.headingPrefix}
        markdown={props.markdown}
      />
    );
  }
  if (block.kind === 'code') {
    return <CodeDiffBlock lines={block.lines} language={block.language} />;
  }
  return <SolidLinesBlock kind={block.kind} lines={block.lines} markdown={props.markdown} />;
}

/** Renders prose edits inline with strikethrough and highlights while keeping code blocks unified. */
export function InlineTextDiffBody(props: InlineTextDiffBodyProps): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-2.5 py-2.5">
      {renderDocumentBlocks(props).map((entry) => (
        <div key={entry.key} className="min-w-0">
          {entry.node}
        </div>
      ))}
    </div>
  );
}
