'use client';

/** Client-side source loading, theme tracking, and Mermaid SVG rendering hooks. */
import { useEffect, useId, useState } from 'react';

import { ArtifactTooLargeError, fetchArtifactBytes } from './artifact-frame';

/** Loading state for Mermaid diagram source bytes. */
export type MermaidSourceState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly code: string }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

/** Loading state for rendered Mermaid SVG output. */
export type MermaidRenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly svg: string }
  | { readonly kind: 'error' };

const MAX_MERMAID_BYTES = 1 * 1024 * 1024;

/** Return inline Mermaid source immediately or fetch and decode a remote `.mmd` / `.mermaid` file. */
export function useMermaidSource(
  source: string | undefined,
  downloadUrl: string | undefined,
): MermaidSourceState {
  const [fetched, setFetched] = useState<MermaidSourceState>({ kind: 'loading' });

  useEffect(() => {
    if (source !== undefined) return undefined;
    if (!downloadUrl) {
      setFetched({ kind: 'error', reason: 'failed' });
      return undefined;
    }
    const controller = new AbortController();
    setFetched({ kind: 'loading' });
    void fetchArtifactBytes(downloadUrl, MAX_MERMAID_BYTES, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        const code = new TextDecoder('utf-8')
          .decode(bytes)
          .replaceAll('\0', '')
          .replaceAll('\r\n', '\n');
        setFetched({ kind: 'ready', code });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const tooLarge = error instanceof ArtifactTooLargeError;
        setFetched({ kind: 'error', reason: tooLarge ? 'too_large' : 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, [downloadUrl, source]);

  if (source !== undefined) return { kind: 'ready', code: source };
  return fetched;
}

/** Lazy-load Mermaid and render sanitized SVG markup matching the active theme. */
export function useMermaidSvg(code: string, dark: boolean): MermaidRenderState {
  const reactId = useId();
  const [state, setState] = useState<MermaidRenderState>({ kind: 'loading' });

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

  return state;
}

/** Track Docket's active light/dark mode without letting OS dark override an explicit light theme. */
export function useDarkThemeFlag(): boolean {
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
