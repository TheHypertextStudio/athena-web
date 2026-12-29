'use client';

import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';

import { CodeBlockFrame } from './code-block-frame';
import { MermaidBlock } from './mermaid-block';

/** Render a Markdown code block with quiet language and copy affordances. */
export default function CodeBlockNodeView({
  editor,
  node,
  selected,
  updateAttributes,
}: NodeViewProps): React.JSX.Element {
  const [editable, setEditable] = useState(editor.isEditable);
  const storedLanguage = typeof node.attrs['language'] === 'string' ? node.attrs['language'] : '';
  const isMermaid =
    storedLanguage.trim().toLowerCase() === 'mermaid' && node.textContent.trim() !== '';
  const hideCodeFrame = isMermaid && (!editable || !selected);

  useEffect(() => {
    const syncEditable = (): void => {
      setEditable(editor.isEditable);
    };
    editor.on('update', syncEditable);
    return () => {
      editor.off('update', syncEditable);
    };
  }, [editor]);

  return (
    <NodeViewWrapper>
      <div className={hideCodeFrame ? 'sr-only' : undefined}>
        <CodeBlockFrame
          code={node.textContent}
          language={storedLanguage}
          editableLanguage={editable}
          onLanguageChange={(language) => {
            updateAttributes({ language: language || null });
          }}
        >
          <NodeViewContent<'code'> as="code" style={{ whiteSpace: 'pre' }} />
        </CodeBlockFrame>
      </div>
      {isMermaid ? (
        <div contentEditable={false}>
          <MermaidBlock code={node.textContent} />
        </div>
      ) : null}
    </NodeViewWrapper>
  );
}
