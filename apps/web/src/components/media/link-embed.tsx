'use client';

/** The one card shown for a link that stands alone, named after the page it points at. */
import { type JSX, useEffect } from 'react';

import type { ApprovedEmbed } from '@/components/library/viewers/embed-registry';
import { ThirdPartyEmbed } from '@/components/library/viewers/third-party-embed';
import { useMentionCard, useRegisterMention } from '@/components/mentions/mention-hydration';

/** Props for {@link LinkEmbed}. */
export interface LinkEmbedProps {
  readonly embed: ApprovedEmbed;
  /** The link's own text, which is just the address when someone pasted it bare. */
  readonly label: string;
}

/**
 * Show an approved video, design, or document as one card.
 *
 * @remarks
 * The title is what the author wrote, or failing that the title the server looked up for the
 * address. Looking it up costs the reader nothing at the provider, which is not contacted until
 * they load the preview.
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
  const kind = embed.aspect === 'video' ? 'video' : 'document';
  const title = written ?? found ?? `${embed.providerLabel} ${kind}`;
  return <ThirdPartyEmbed embed={embed} title={title} layout="row" />;
}
