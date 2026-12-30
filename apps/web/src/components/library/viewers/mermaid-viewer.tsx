'use client';

/** Shared Mermaid diagram viewer rendered inline in prose, inside a pop-out panel, or in Library. */
import { InlineBanner } from '@docket/ui/components';
import {
  Blueprint,
  Check,
  Code,
  Copy,
  FitScreen,
  Maximize,
  Workflow,
  ZoomIn,
  ZoomOut,
} from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  ExclusiveChoice,
  Skeleton,
  Surface,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { useCopyFeedback } from '@/lib/use-copy-feedback';

import { ArtifactFallback, ArtifactFrame, ArtifactLoading } from './artifact-frame';
import { MermaidPanelSheet } from './mermaid-panel-sheet';
import {
  type MermaidRenderState,
  useDarkThemeFlag,
  useMermaidSource,
  useMermaidSvg,
} from './use-mermaid-viewer';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link MermaidViewer}. */
export interface MermaidViewerProps {
  /** Inline Mermaid source text (for example from a Markdown fenced code block). */
  readonly source?: string | undefined;
  /** Authorized download URL supplying `.mmd` / `.mermaid` file bytes. */
  readonly downloadUrl?: string | undefined;
  /** Accessible diagram title (defaults to `'Mermaid diagram'`). */
  readonly title?: string | undefined;
  /** Original filename for download fallbacks. */
  readonly fileName?: string | null | undefined;
  /** Offer a button to pop the diagram out into a panel/fullscreen sheet when rendered inline. */
  readonly expandable?: boolean | undefined;
  /** Surface tone used when rendered inline outside a bleed host. */
  readonly surfaceTone?: 'card' | 'page' | undefined;
  /** Surface shape used when rendered inline outside a bleed host. */
  readonly surfaceShape?: 'small' | 'medium' | undefined;
  /** Extra classes merged onto the inline frame container when not in bleed mode. */
  readonly className?: string | undefined;
}

const MERMAID_MIMES = new Set(['text/vnd.mermaid', 'application/vnd.mermaid', 'text/x-mermaid']);
const MERMAID_EXT_RE = /\.(?:mmd|mermaid)$/i;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** Identify Mermaid diagram uploads by MIME type or filename extension. */
export function isMermaidFile(mimeType: string, fileName: string): boolean {
  const normalizedMime = mimeType.trim().toLowerCase().split(';')[0] ?? '';
  return MERMAID_MIMES.has(normalizedMime) || MERMAID_EXT_RE.test(fileName.trim());
}

/**
 * Render a Mermaid diagram using the single shared renderer across inline prose, pop-out panels,
 * and standalone Library files.
 *
 * @remarks
 * Uses Mermaid's `strict` security level and lazy-imports the bundle only when a diagram renders.
 * Syntax errors degrade to a critical banner above the exact source text.
 */
export function MermaidViewer({
  source,
  downloadUrl,
  title = 'Mermaid diagram',
  fileName,
  expandable = false,
  surfaceTone = 'card',
  surfaceShape = 'medium',
  className,
}: MermaidViewerProps): JSX.Element {
  const { bleed } = useViewerHost();
  const sourceState = useMermaidSource(source, downloadUrl);
  const [panelOpen, setPanelOpen] = useState(false);

  if (sourceState.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (sourceState.kind === 'error') {
    const message =
      sourceState.reason === 'too_large'
        ? 'This diagram is too large to preview here.'
        : 'Could not preview this diagram.';
    return <ArtifactFallback title={message} downloadUrl={downloadUrl} fileName={fileName} />;
  }

  return (
    <>
      <MermaidReadyView
        code={sourceState.code}
        title={title}
        bleed={bleed}
        expandable={expandable}
        surfaceTone={surfaceTone}
        surfaceShape={surfaceShape}
        className={className}
        onExpand={() => {
          setPanelOpen(true);
        }}
      />
      {expandable && !bleed ? (
        <MermaidPanelSheet open={panelOpen} title={title} onOpenChange={setPanelOpen}>
          <MermaidViewer source={sourceState.code} title={title} />
        </MermaidPanelSheet>
      ) : null}
    </>
  );
}

interface MermaidReadyViewProps {
  readonly code: string;
  readonly title: string;
  readonly bleed: boolean;
  readonly expandable: boolean;
  readonly surfaceTone: 'card' | 'page';
  readonly surfaceShape: 'small' | 'medium';
  readonly className?: string | undefined;
  readonly onExpand: () => void;
}

function MermaidReadyView({
  code,
  title,
  bleed,
  expandable,
  surfaceTone,
  surfaceShape,
  className,
  onExpand,
}: MermaidReadyViewProps): JSX.Element {
  const [mode, setMode] = useState<'diagram' | 'source'>('diagram');
  const [zoom, setZoom] = useState<number>(1);
  const [fitToStage, setFitToStage] = useState(true);
  const dark = useDarkThemeFlag();
  const renderState = useMermaidSvg(code, dark);
  const {
    state: copyState,
    announcement,
    copyText,
  } = useCopyFeedback({
    copiedMessage: 'Diagram source copied.',
    failedMessage: 'Could not copy diagram source. Try again.',
  });

  const showSource = mode === 'source' || renderState.kind === 'error';
  const modeSwitch = (
    <MermaidModeSwitch
      showSource={showSource}
      hasError={renderState.kind === 'error'}
      onModeChange={setMode}
    />
  );
  const zoomControls =
    bleed && !showSource && renderState.kind === 'ready' ? (
      <MermaidZoomControls
        zoom={zoom}
        fitToStage={fitToStage}
        onStep={(direction) => {
          setFitToStage(false);
          setZoom((current) => nextZoomStep(current, direction));
        }}
        onResetFit={() => {
          setFitToStage(true);
          setZoom(1);
        }}
      />
    ) : undefined;

  return (
    <ArtifactFrame
      ariaLabel={title}
      surfaceTone={surfaceTone}
      surfaceShape={surfaceShape}
      className={className}
      meta={bleed ? modeSwitch : <MermaidBadge />}
      controls={bleed ? zoomControls : modeSwitch}
      actions={
        <MermaidActions
          copyState={copyState}
          showExpand={expandable && !bleed && renderState.kind !== 'error'}
          onCopy={() => {
            void copyText(code);
          }}
          onExpand={onExpand}
        />
      }
    >
      <MermaidStage
        bleed={bleed}
        sourceTone={bleed ? 'page' : surfaceTone}
        showSource={showSource}
        renderState={renderState}
        code={code}
        fitToStage={fitToStage}
        zoom={zoom}
      />
      <LiveAnnouncement message={announcement} />
    </ArtifactFrame>
  );
}

function MermaidBadge(): JSX.Element {
  return (
    <span className="text-on-surface-variant text-label-medium inline-flex items-center gap-1.5 font-mono">
      <Blueprint aria-hidden className="size-4 shrink-0" />
      Mermaid
    </span>
  );
}

interface MermaidModeSwitchProps {
  readonly showSource: boolean;
  readonly hasError: boolean;
  readonly onModeChange: (mode: 'diagram' | 'source') => void;
}

function MermaidModeSwitch({
  showSource,
  hasError,
  onModeChange,
}: MermaidModeSwitchProps): JSX.Element {
  return (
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
  );
}

interface MermaidZoomControlsProps {
  readonly zoom: number;
  readonly fitToStage: boolean;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onResetFit: () => void;
}

function MermaidZoomControls({
  zoom,
  fitToStage,
  onStep,
  onResetFit,
}: MermaidZoomControlsProps): JSX.Element {
  const minZoom = ZOOM_STEPS[0];
  const maxZoom = ZOOM_STEPS.at(-1) ?? 2;
  return (
    <div className="flex items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        aria-label="Zoom out"
        disabled={!fitToStage && zoom <= minZoom}
        onClick={() => {
          onStep(-1);
        }}
      >
        <ZoomOut aria-hidden className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={fitToStage ? 'Fit diagram active' : 'Fit diagram'}
        aria-pressed={fitToStage}
        className="font-mono tabular-nums"
        onClick={onResetFit}
      >
        {fitToStage ? <FitScreen aria-hidden className="size-4" /> : `${Math.round(zoom * 100)}%`}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        aria-label="Zoom in"
        disabled={!fitToStage && zoom >= maxZoom}
        onClick={() => {
          onStep(1);
        }}
      >
        <ZoomIn aria-hidden className="size-4" />
      </Button>
    </div>
  );
}

interface MermaidActionsProps {
  readonly copyState: 'idle' | 'copied' | 'failed';
  readonly showExpand: boolean;
  readonly onCopy: () => void;
  readonly onExpand: () => void;
}

function MermaidActions({
  copyState,
  showExpand,
  onCopy,
  onExpand,
}: MermaidActionsProps): JSX.Element {
  const copyLabel = copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Retry' : 'Copy';
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={copyState === 'copied' ? 'Copied diagram source' : 'Copy diagram source'}
            onClick={onCopy}
          >
            {copyState === 'copied' ? (
              <Check aria-hidden className="size-4" />
            ) : (
              <Copy aria-hidden className="size-4" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{copyLabel === 'Copy' ? 'Copy diagram source' : copyLabel}</TooltipContent>
      </Tooltip>
      {showExpand ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              aria-label="Open diagram in panel"
              onClick={onExpand}
            >
              <Maximize aria-hidden className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open diagram in panel</TooltipContent>
        </Tooltip>
      ) : null}
    </TooltipProvider>
  );
}

interface MermaidStageProps {
  readonly bleed: boolean;
  readonly sourceTone: 'card' | 'page';
  readonly showSource: boolean;
  readonly renderState: MermaidRenderState;
  readonly code: string;
  readonly fitToStage: boolean;
  readonly zoom: number;
}

function MermaidStage({
  bleed,
  sourceTone,
  showSource,
  renderState,
  code,
  fitToStage,
  zoom,
}: MermaidStageProps): JSX.Element {
  if (showSource) {
    return (
      <Surface
        tone={sourceTone}
        shape="none"
        className={
          bleed
            ? 'flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3.5 @2xl:px-6 @2xl:py-4'
            : 'flex flex-col gap-2 px-3 py-2.5'
        }
      >
        {renderState.kind === 'error' ? (
          <InlineBanner
            tone="critical"
            density="compact"
            title="Could not render diagram. Check the diagram syntax."
          />
        ) : null}
        <pre className="text-body-small text-on-surface m-0 overflow-x-auto font-mono">
          <code>{code}</code>
        </pre>
      </Surface>
    );
  }
  if (renderState.kind === 'loading') {
    return (
      <div className={bleed ? 'flex min-h-0 flex-1 items-center justify-center p-4' : 'p-3'}>
        <Skeleton
          className={bleed ? 'h-72 w-full max-w-3xl rounded-md' : 'h-36 w-full rounded-md'}
        />
      </div>
    );
  }
  if (renderState.kind === 'error') return <></>;
  if (!bleed) {
    return (
      <div
        className="flex justify-center overflow-x-auto p-2.5 [&_svg]:h-auto [&_svg]:max-w-full"
        dangerouslySetInnerHTML={{ __html: renderState.svg }}
      />
    );
  }
  return (
    <Surface
      tone="well"
      shape="none"
      className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3 @2xl:p-6"
    >
      <Surface
        tone="page"
        shape="small"
        className="ring-outline-variant/40 flex w-full max-w-5xl items-center justify-center p-4 ring-1 @2xl:p-6"
      >
        <div
          className={
            fitToStage
              ? 'flex w-full justify-center [&_svg]:h-auto [&_svg]:w-full'
              : 'flex w-full justify-center transition-transform'
          }
          style={
            fitToStage ? undefined : { transform: `scale(${zoom})`, transformOrigin: 'center top' }
          }
          dangerouslySetInnerHTML={{ __html: renderState.svg }}
        />
      </Surface>
    </Surface>
  );
}

function nextZoomStep(currentZoom: number, direction: -1 | 1): number {
  const index = ZOOM_STEPS.findIndex((step) => step >= currentZoom - 0.01);
  const current = index === -1 ? 2 : index;
  const clamped = Math.min(ZOOM_STEPS.length - 1, Math.max(0, current + direction));
  return ZOOM_STEPS[clamped] ?? 1;
}
