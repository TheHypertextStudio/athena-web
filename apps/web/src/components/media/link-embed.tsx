'use client';

/** The page a link points at, shown in place when the link stands alone. */
import { cn } from '@docket/ui/lib/utils';
import { type JSX, useEffect } from 'react';

import type { ApprovedEmbed } from '@/components/library/viewers/embed-registry';
import { useMentionCard, useRegisterMention } from '@/components/mentions/mention-hydration';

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
 * The provider's frame loads as it scrolls into view, with nothing to press. The frame is sandboxed
 * away from Docket's cookies and origin. It draws its own title and its own way out to the provider,
 * so Docket adds neither. Words the author wrote over the link stay beneath it.
 *
 * The frame is named for assistive technology by those words, or failing them by the title the
 * server looked up for the address.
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
    <figure className="flex min-w-0 flex-col gap-1">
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
          'bg-surface-container border-outline-variant w-full rounded-lg border',
          video ? 'aspect-video' : 'h-[480px]',
        )}
      />
      {written ? (
        <figcaption className="text-on-surface-variant text-label-medium">{written}</figcaption>
      ) : null}
    </figure>
  );
}
