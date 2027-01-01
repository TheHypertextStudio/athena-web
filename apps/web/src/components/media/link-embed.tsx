'use client';

/** The page a link points at, shown in place when the link stands alone. */
import { FileVideo, Globe, OpenInNew } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button } from '@docket/ui/primitives';
import { type JSX, useEffect } from 'react';

import type { ApprovedEmbed } from '@/components/library/viewers/embed-registry';
import { useMentionCard, useRegisterMention } from '@/components/mentions/mention-hydration';

import { MediaRow } from './media-row';

/** Props for {@link LinkEmbed}. */
export interface LinkEmbedProps {
  readonly embed: ApprovedEmbed;
  /** The link's own text, which is just the address when someone pasted it bare. */
  readonly label: string;
}

/**
 * Show an approved video, design, or document in place.
 *
 * @remarks
 * The same card as other media: a header naming it, with the way out to its provider, then the
 * provider's frame, which loads as it scrolls into view with nothing to press. The frame is sandboxed
 * away from Docket's cookies and origin.
 *
 * It is named by the words the author wrote over the link, or failing them by the title the server
 * looked up for the address.
 */
export function LinkEmbed({ embed, label }: LinkEmbedProps): JSX.Element {
  const url = embed.externalUrl;
  const register = useRegisterMention();
  const { card } = useMentionCard({ kind: 'external', url });
  useEffect(() => {
    register({ kind: 'external', url });
  }, [register, url]);
  const words = label.trim();
  const written = words === '' || words === url ? null : words;
  const found = card?.kind === 'external' ? card.resource.title : null;
  const video = embed.aspect === 'video';
  const title = written ?? found ?? `${embed.providerLabel} ${video ? 'video' : 'document'}`;
  return (
    <MediaRow
      icon={video ? FileVideo : Globe}
      title={title}
      meta={embed.providerLabel}
      onOpen={null}
      actions={
        <Button asChild variant="ghost" controlSize="sm" iconOnly>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${title} in ${embed.providerLabel}`}
            data-control=""
          >
            <OpenInNew aria-hidden className="size-5" />
          </a>
        </Button>
      }
    >
      <iframe
        src={embed.embedUrl}
        title={title}
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="fullscreen"
        // YouTube refuses to play without knowing which site is asking (its error 153), so it gets
        // Docket's origin and nothing of the page. Every other provider gets nothing.
        referrerPolicy={
          embed.providerLabel === 'YouTube' ? 'strict-origin-when-cross-origin' : 'no-referrer'
        }
        loading="lazy"
        className={cn(
          'bg-surface-container w-full rounded-md border-0',
          video ? 'aspect-video' : 'h-[480px]',
        )}
      />
    </MediaRow>
  );
}
