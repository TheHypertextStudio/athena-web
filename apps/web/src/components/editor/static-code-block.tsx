'use client';

import type { JSX, ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';

import { CodeBlockFrame } from './code-block-frame';
import { codeLanguageLoader } from './code-language-loader';
import { MermaidBlock } from './mermaid-block';

type HighlightTree = NonNullable<ReturnType<typeof codeLanguageLoader.highlight>>;
type HighlightNode = HighlightTree['children'][number];

function renderHighlightNode(node: HighlightNode, key: string): ReactNode {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return null;
  const classes = Array.isArray(node.properties.className)
    ? node.properties.className.filter((value): value is string => typeof value === 'string')
    : [];
  return (
    <span key={key} className={classes.join(' ')}>
      {node.children.map((child, index) => renderHighlightNode(child, `${key}-${index}`))}
    </span>
  );
}

/** Props for {@link StaticCode}. */
export interface StaticCodeProps {
  readonly language: string;
  readonly value: string;
}

/** Highlight one static code block after its exact grammar chunk settles, or render Mermaid diagrams. */
export function StaticCode({ language, value }: StaticCodeProps): JSX.Element {
  const isMermaid = language.trim().toLowerCase() === 'mermaid';
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (isMermaid) return undefined;
    let active = true;
    void codeLanguageLoader.ensure(language).then(() => {
      if (active) setRevision((current) => current + 1);
    });
    return () => {
      active = false;
    };
  }, [isMermaid, language]);

  const tree = useMemo(
    () => (isMermaid ? null : codeLanguageLoader.highlight(language, value)),
    [isMermaid, language, value, revision],
  );
  if (isMermaid) return <MermaidBlock code={value} />;
  return (
    <CodeBlockFrame code={value} language={language}>
      <code style={{ whiteSpace: 'pre' }}>
        {tree?.children.map((node, index) => renderHighlightNode(node, String(index))) ?? value}
      </code>
    </CodeBlockFrame>
  );
}
