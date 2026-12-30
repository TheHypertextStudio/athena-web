'use client';

/** Inline prose adapter delegating to the shared {@link MermaidViewer}. */
import type { JSX } from 'react';

import { MermaidViewer } from '@/components/library/viewers/mermaid-viewer';

/** Props for {@link MermaidBlock}. */
export interface MermaidBlockProps {
  /** Raw Mermaid diagram source. */
  readonly code: string;
}

/** Render a fenced `mermaid` code block inline with a pop-out panel option. */
export function MermaidBlock({ code }: MermaidBlockProps): JSX.Element {
  return (
    <MermaidViewer
      source={code}
      title="Mermaid diagram"
      expandable
      surfaceTone="page"
      surfaceShape="small"
      className="my-2.5"
    />
  );
}
