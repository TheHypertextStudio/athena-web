'use client';

/** Click-to-load, sandboxed embed facade for approved third-party documents, designs, and videos. */
import { FileVideo, Globe, OpenInNew, Play, X } from '@docket/ui/icons';
import { Button, Surface } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { ArtifactFrame } from './artifact-frame';
import type { ApprovedEmbed } from './embed-registry';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link ThirdPartyEmbed}. */
export interface ThirdPartyEmbedProps {
  /** Strictly allowlisted embed descriptor produced by {@link resolveApprovedEmbed}. */
  readonly embed: ApprovedEmbed;
  /** Human-readable title displayed on the facade before the iframe loads. */
  readonly title: string;
  /** Optional thumbnail already available on the resource row. */
  readonly thumbnailUrl?: string | null | undefined;
}

/**
 * Render an approved third-party embed behind a click-to-load privacy facade.
 *
 * @remarks
 * No request reaches the third-party provider until the reader explicitly clicks "Load preview".
 * Once loaded, the iframe stays sandboxed away from Docket cookies, origin, and top navigation.
 */
export function ThirdPartyEmbed({ embed, title, thumbnailUrl }: ThirdPartyEmbedProps): JSX.Element {
  const [loaded, setLoaded] = useState(false);
  const { bleed } = useViewerHost();
  if (!loaded) {
    const facade = (
      <EmbedFacade
        embed={embed}
        title={title}
        thumbnailUrl={thumbnailUrl}
        bleed={bleed}
        onLoad={() => {
          setLoaded(true);
        }}
      />
    );
    return bleed ? (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
        {facade}
      </div>
    ) : (
      facade
    );
  }
  const ProviderIcon = embed.aspect === 'video' ? FileVideo : Globe;
  const frameClass = bleed
    ? 'min-h-[420px] flex-1 w-full'
    : embed.aspect === 'video'
      ? 'aspect-video w-full'
      : 'h-[480px] min-h-[420px] w-full';
  return (
    <ArtifactFrame
      ariaLabel={`${embed.providerLabel} embedded preview: ${title}`}
      meta={
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <ProviderIcon aria-hidden className="size-3.5 shrink-0" />
          {embed.providerLabel} · {embed.host}
        </span>
      }
      controls={
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setLoaded(false);
            }}
          >
            <X aria-hidden className="size-4" />
            Unload preview
          </Button>
          {bleed ? null : (
            <Button asChild variant="ghost" size="sm">
              <a href={embed.externalUrl} target="_blank" rel="noopener noreferrer">
                <OpenInNew aria-hidden className="size-4" />
                Open externally
              </a>
            </Button>
          )}
        </>
      }
    >
      <iframe
        src={embed.embedUrl}
        title={title}
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="fullscreen"
        referrerPolicy="no-referrer"
        loading="lazy"
        className={`${frameClass} border-0`}
      />
    </ArtifactFrame>
  );
}

interface EmbedFacadeProps {
  readonly embed: ApprovedEmbed;
  readonly title: string;
  readonly thumbnailUrl?: string | null | undefined;
  readonly bleed: boolean;
  readonly onLoad: () => void;
}

function EmbedFacade({ embed, title, thumbnailUrl, bleed, onLoad }: EmbedFacadeProps): JSX.Element {
  const ProviderIcon = embed.aspect === 'video' ? FileVideo : Globe;
  return (
    <Surface
      as="section"
      tone="card"
      shape={bleed ? 'small' : 'medium'}
      aria-label={`${embed.providerLabel} embed: ${title}`}
      className={
        bleed
          ? 'flex w-full max-w-lg min-w-0 flex-col gap-2.5 p-4'
          : 'flex min-w-0 flex-col gap-2.5 p-3.5'
      }
    >
      {thumbnailUrl ? (
        <img src={thumbnailUrl} alt="" className="max-h-56 w-full rounded-md object-cover" />
      ) : null}
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-on-surface-variant text-label-medium inline-flex items-center gap-1.5 font-mono">
          <ProviderIcon aria-hidden className="size-3.5 shrink-0" />
          {embed.providerLabel} · {embed.host}
        </p>
        <p className="text-on-surface text-title-small wrap-anywhere">{title}</p>
        <p className="text-on-surface-variant text-body-small">
          Loads embedded content from {embed.providerLabel}.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onLoad}>
          <Play aria-hidden className="size-4" />
          Load preview
        </Button>
        <Button asChild variant="secondary" size="sm">
          <a href={embed.externalUrl} target="_blank" rel="noopener noreferrer">
            <OpenInNew aria-hidden className="size-4" />
            Open externally
          </a>
        </Button>
      </div>
    </Surface>
  );
}
