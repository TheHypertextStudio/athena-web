'use client';

/** Client-only Mermaid diagram renderer with strict sanitization and source fallback. */
import { InlineBanner } from '@docket/ui/components';
import { Blueprint, Check, Code, Copy, Workflow } from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  ExclusiveChoice,
  Separator,
  Skeleton,
  Surface,
} from '@docket/ui/primitives';
import { type JSX, useEffect, useId, useState } from 'react';

import { useCopyFeedback } from '@/lib/use-copy-feedback';

/** Props for {@link MermaidBlock}. */
export interface MermaidBlockProps {
  /** Raw Mermaid diagram source. */
  readonly code: string;
}

/**
 * Render a fenced `mermaid` code block safely with Diagram / Source toggle and copy action.
 *
 * @remarks
 * Uses Mermaid's `strict` security level and lazy-imports the bundle only when a page actually
 * contains a diagram. Syntax errors degrade to a compact banner above the exact source text.
 */
export function MermaidBlock({ code }: MermaidBlockProps): JSX.Element {
  const reactId = useId();
  const [mode, setMode] = useState<'diagram' | 'source'>('diagram');
  const [state, setState] = useState<RenderState>({ kind: 'loading' });
  const dark = useDarkThemeFlag();
  const {
    state: copyState,
    announcement,
    copyText,
  } = useCopyFeedback({
    copiedMessage: 'Diagram source copied.',
    failedMessage: 'Could not copy diagram source. Try again.',
  });

  useEffect(() => {
    let active = true;
    setState({ kind: 'loading' });
    const renderId = `docket-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${String(Date.now())}`;
    void renderMermaidSvg(code, renderId, dark)
      .then((svg) => {
        if (active) setState({ kind: 'ready', svg });
      })
      .catch(() => {
        if (active) setState({ kind: 'error' });
      });
    return () => {
      active = false;
    };
  }, [code, dark, reactId]);

  const showSource = mode === 'source' || state.kind === 'error';
  return (
    <Surface
      as="section"
      tone="page"
      shape="small"
      aria-label="Mermaid diagram"
      className="my-2.5 overflow-hidden"
    >
      <MermaidHeader
        showSource={showSource}
        hasError={state.kind === 'error'}
        copyState={copyState}
        onModeChange={setMode}
        onCopy={() => {
          void copyText(code);
        }}
      />
      <Separator />
      {state.kind === 'error' ? (
        <div className="px-2.5 pt-2">
          <InlineBanner
            tone="critical"
            density="compact"
            title="Could not render diagram. Check the diagram syntax."
          />
        </div>
      ) : null}
      <MermaidBody showSource={showSource} state={state} code={code} />
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
    </Surface>
  );
}

type RenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly svg: string }
  | { readonly kind: 'error' };

interface MermaidHeaderProps {
  readonly showSource: boolean;
  readonly hasError: boolean;
  readonly copyState: 'idle' | 'copied' | 'failed';
  readonly onModeChange: (mode: 'diagram' | 'source') => void;
  readonly onCopy: () => void;
}

function MermaidHeader({
  showSource,
  hasError,
  copyState,
  onModeChange,
  onCopy,
}: MermaidHeaderProps): JSX.Element {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
      <span className="text-on-surface-variant text-label-medium inline-flex items-center gap-1.5 font-mono">
        <Blueprint aria-hidden className="size-4 shrink-0" />
        Mermaid
      </span>
      <div className="flex items-center gap-1.5">
        <ControlGroup controlSize="sm">
          <ExclusiveChoice
            label="Mermaid view"
            value={showSource ? 'source' : 'diagram'}
            onValueChange={(next) => {
              onModeChange(next as 'diagram' | 'source');
            }}
            items={[
              {
                value: 'diagram',
                label: (
                  <>
                    <Workflow aria-hidden className="size-3.5" />
                    Diagram
                  </>
                ),
                disabled: hasError,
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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Copy diagram source"
          onClick={onCopy}
        >
          {copyState === 'copied' ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Retry' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

interface MermaidBodyProps {
  readonly showSource: boolean;
  readonly state: RenderState;
  readonly code: string;
}

function MermaidBody({ showSource, state, code }: MermaidBodyProps): JSX.Element {
  if (showSource) {
    return (
      <pre className="text-body-small text-on-surface m-0 overflow-x-auto px-3 py-2.5 font-mono">
        <code>{code}</code>
      </pre>
    );
  }
  if (state.kind === 'loading') {
    return (
      <div className="p-3">
        <Skeleton className="h-36 w-full rounded-md" />
      </div>
    );
  }
  if (state.kind === 'error') return <></>;
  return (
    <div
      className="flex justify-center overflow-x-auto p-2.5 [&_svg]:h-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}

function resolveDarkTheme(): boolean {
  const attribute = document.documentElement.dataset['theme'];
  if (attribute === 'dark' || attribute === 'light') return attribute === 'dark';
  if (document.documentElement.classList.contains('dark')) return true;
  if (document.documentElement.classList.contains('light')) return false;
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function useDarkThemeFlag(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const syncTheme = (): void => {
      setDark(resolveDarkTheme());
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    media?.addEventListener('change', syncTheme);
    return () => {
      observer.disconnect();
      media?.removeEventListener('change', syncTheme);
    };
  }, []);
  return dark;
}

async function renderMermaidSvg(code: string, renderId: string, dark: boolean): Promise<string> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'neutral',
    suppressErrorRendering: true,
  });
  await mermaid.parse(code);
  const { svg } = await mermaid.render(renderId, code);
  return svg;
}
