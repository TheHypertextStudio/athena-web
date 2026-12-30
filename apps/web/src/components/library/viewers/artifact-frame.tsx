'use client';

/** Shared frame, utility bar, loading skeleton, and fallback states for inline artifact viewers. */
import { InlineBanner } from '@docket/ui/components';
import { cn } from '@docket/ui';
import { Download } from '@docket/ui/icons';
import { Button, Separator, Skeleton, Surface } from '@docket/ui/primitives';
import type { JSX, KeyboardEventHandler, ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useViewerHost } from './viewer-host-context';

/** Error raised when an artifact exceeds the inline viewer byte ceiling. */
export class ArtifactTooLargeError extends Error {
  constructor() {
    super('artifact_too_large');
    this.name = 'ArtifactTooLargeError';
  }
}

/** Props for {@link ArtifactFrame}. */
export interface ArtifactFrameProps {
  /** Short format or position telemetry, or leading controls, on the left side of the utility bar. */
  readonly meta?: ReactNode;
  /** Controls placed on the right side of the utility bar (pagination, zoom, open, toggle). */
  readonly controls?: ReactNode;
  /** Item-level actions (such as Copy) portaled into the host's trailing action cluster when bleed is active. */
  readonly actions?: ReactNode;
  /** Main viewer viewport content. */
  readonly children: ReactNode;
  /** Optional footer note for honest truncation or metadata. */
  readonly footer?: ReactNode;
  /** Accessible label identifying this viewer region. */
  readonly ariaLabel: string;
  /** Optional keyboard handler for pager navigation when focused. */
  readonly onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  /** Surface tone used when rendered inline outside a bleed host (default `'card'`). */
  readonly surfaceTone?: 'card' | 'page' | undefined;
  /** Surface shape used when rendered inline outside a bleed host (default `'medium'`). */
  readonly surfaceShape?: 'small' | 'medium' | undefined;
  /** Extra classes applied to the inline frame container when not in bleed mode. */
  readonly className?: string | undefined;
}

/** Props for {@link ArtifactFallback}. */
export interface ArtifactFallbackProps {
  /** Application-owned summary sentence explaining why preview is unavailable. */
  readonly title: string;
  /** Optional download URL so the reader can always reach the original bytes. */
  readonly downloadUrl?: string | null | undefined;
  /** Suggested filename for the download anchor. */
  readonly fileName?: string | null | undefined;
}

/** Render the uniform compact utility bar + content surface shared by every artifact viewer. */
export function ArtifactFrame(props: ArtifactFrameProps): JSX.Element {
  const {
    meta,
    controls,
    actions,
    children,
    footer,
    ariaLabel,
    onKeyDown,
    surfaceTone = 'card',
    surfaceShape = 'medium',
    className,
  } = props;
  const host = useViewerHost();
  if (host.bleed) {
    return (
      <BleedArtifactFrame
        {...props}
        toolbarSlot={host.toolbarSlot}
        actionsSlot={host.actionsSlot}
      />
    );
  }
  const showHeader = Boolean(meta) || Boolean(controls) || Boolean(actions);

  return (
    <Surface
      as="section"
      tone={surfaceTone}
      shape={surfaceShape}
      aria-label={ariaLabel}
      tabIndex={onKeyDown ? 0 : undefined}
      onKeyDown={onKeyDown}
      className={cn(
        'focus-visible:ring-primary @container flex min-w-0 flex-col overflow-hidden outline-none focus-visible:ring-2',
        className,
      )}
    >
      {showHeader ? (
        <>
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-1.5 px-2.5 py-1">
            <div className="text-on-surface-variant text-label-medium flex min-w-0 items-center gap-1.5">
              {meta}
            </div>
            {controls || actions ? (
              <div className="flex flex-wrap items-center gap-1">
                {controls}
                {actions}
              </div>
            ) : null}
          </div>
          <Separator />
        </>
      ) : null}
      <div className="min-w-0 flex-1">{children}</div>
      {footer ? (
        <>
          <Separator />
          <div className="text-on-surface-variant text-label-medium px-3 py-2">{footer}</div>
        </>
      ) : null}
    </Surface>
  );
}

/** Props for {@link ArtifactLoading}. */
export interface ArtifactLoadingProps {
  /** Accessible label describing what is loading. */
  readonly label: string;
}

/** Layout-matched skeleton shown while artifact bytes download or parse. */
export function ArtifactLoading({ label }: ArtifactLoadingProps): JSX.Element {
  const { bleed } = useViewerHost();
  if (bleed) {
    return (
      <div role="status" aria-label={label} className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="min-h-60 w-full flex-1 rounded-md" />
      </div>
    );
  }
  return (
    <Surface
      tone="card"
      shape="medium"
      role="status"
      aria-label={label}
      className="flex flex-col gap-3 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-6 w-24" />
      </div>
      <Skeleton className="h-64 w-full rounded-md" />
    </Surface>
  );
}

/** Recoverable error or unsupported-content state with a direct download escape hatch. */
export function ArtifactFallback({
  title,
  downloadUrl,
  fileName,
}: ArtifactFallbackProps): JSX.Element {
  return (
    <InlineBanner tone="critical" density="compact" title={title}>
      {downloadUrl ? (
        <Button asChild variant="secondary" size="sm">
          <a href={downloadUrl} download={fileName ?? true} data-native-navigation="">
            <Download aria-hidden className="size-4" />
            Download
          </a>
        </Button>
      ) : null}
    </InlineBanner>
  );
}

/** Fetch an authenticated artifact into a bounded byte buffer for client-side parsing. */
export async function fetchArtifactBytes(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const response = await fetch(url, { credentials: 'include', signal });
  if (!response.ok) throw new Error('artifact_fetch_failed');
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) throw new ArtifactTooLargeError();
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new ArtifactTooLargeError();
  return new Uint8Array(buffer);
}

interface BleedArtifactFrameProps extends ArtifactFrameProps {
  readonly toolbarSlot: HTMLDivElement | null;
  readonly actionsSlot: HTMLDivElement | null;
}

function BleedArtifactFrame({
  meta,
  controls,
  actions,
  children,
  footer,
  ariaLabel,
  onKeyDown,
  toolbarSlot,
  actionsSlot,
}: BleedArtifactFrameProps): JSX.Element {
  const showHeader = Boolean(meta) || Boolean(controls);
  const portaledControls =
    showHeader && toolbarSlot
      ? createPortal(
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 @2xl:flex-initial @2xl:justify-end">
            {meta ? (
              <div className="text-on-surface-variant text-label-medium flex min-w-0 items-center gap-1">
                {meta}
              </div>
            ) : null}
            {controls ? <div className="flex flex-wrap items-center gap-1">{controls}</div> : null}
          </div>,
          toolbarSlot,
        )
      : null;
  const portaledActions = actions && actionsSlot ? createPortal(actions, actionsSlot) : null;
  return (
    <section
      aria-label={ariaLabel}
      tabIndex={onKeyDown ? 0 : undefined}
      onKeyDown={onKeyDown}
      className="focus-visible:ring-primary @container flex min-h-0 min-w-0 flex-1 flex-col outline-none focus-visible:ring-2"
    >
      {portaledControls}
      {portaledActions}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
      {footer ? (
        <>
          <Separator />
          <div className="text-on-surface-variant text-label-medium shrink-0 px-3 py-2 @2xl:px-4">
            {footer}
          </div>
        </>
      ) : null}
    </section>
  );
}
