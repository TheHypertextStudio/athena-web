'use client';

/** Sandboxed embed of an approved third-party document, design, or video. */
import { FileVideo, Globe, OpenInNew } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { ArtifactFrame } from './artifact-frame';
import type { ApprovedEmbed } from './embed-registry';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link ThirdPartyEmbed}. */
export interface ThirdPartyEmbedProps {
  /** Strictly allowlisted embed descriptor produced by {@link resolveApprovedEmbed}. */
  readonly embed: ApprovedEmbed;
  /** Names the embedded content for a screen reader. */
  readonly title: string;
}

/**
 * Show an approved third-party embed as soon as it nears the viewport.
 *
 * @remarks
 * The provider learns that someone opened the embed, never which Docket page it is on. The sandbox keeps
 * the frame away from Docket's cookies, origin, and top navigation. The page that hosts a bleed viewer
 * already shows the title and an Open link, so the embed adds neither.
 */
export function ThirdPartyEmbed({ embed, title }: ThirdPartyEmbedProps): JSX.Element {
  const { bleed } = useViewerHost();
  const ProviderIcon = embed.aspect === 'video' ? FileVideo : Globe;
  const inlineFrame =
    embed.aspect === 'video' ? 'aspect-video w-full' : 'h-[480px] min-h-[420px] w-full';
  return (
    <ArtifactFrame
      ariaLabel={`${embed.providerLabel}: ${title}`}
      meta={
        bleed ? undefined : (
          <>
            <ProviderIcon aria-hidden className="size-3.5 shrink-0" />
            {embed.providerLabel}
          </>
        )
      }
      controls={
        bleed ? undefined : (
          <Button asChild variant="ghost" size="sm">
            <a href={embed.externalUrl} target="_blank" rel="noopener noreferrer">
              <OpenInNew aria-hidden className="size-4" />
              Open
            </a>
          </Button>
        )
      }
    >
      <iframe
        src={embed.embedUrl}
        title={title}
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="fullscreen"
        // YouTube refuses to play (error 153) unless it can see which site embeds it. This sends
        // Docket's address without the page's path, and nothing at all to the other providers.
        referrerPolicy={embed.provider === 'youtube' ? 'strict-origin' : 'no-referrer'}
        loading="lazy"
        className={`${bleed ? 'min-h-[420px] w-full flex-1' : inlineFrame} border-0`}
      />
    </ArtifactFrame>
  );
}
