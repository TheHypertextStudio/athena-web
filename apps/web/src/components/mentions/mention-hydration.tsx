'use client';

/**
 * Resolve every chip in one surface with a single request.
 *
 * @remarks
 * A chip that fetched its own card would make a six-mention description cost six requests, and a
 * long document far worse. Instead each chip registers its reference with this provider, the
 * provider issues one batched query, and chips read their card out of context.
 *
 * Chips render immediately from the label their author typed, so nothing here is on the critical
 * path of *seeing* a mention — only of seeing its preview.
 */
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type {
  MentionCard,
  MentionHydrateOut,
  MentionItem,
  MentionRef,
} from '../../lib/contracts/mention';
import { mentionRefKey } from '../../lib/contracts/mention';

import { api } from '@/lib/api';
import { apiQueryOptions, STALE, useApiQuery } from '@/lib/query';
import { queryKeys } from '@/lib/query-keys';

/** An external picker result, narrowed from the mention item union. */
export type ExternalMentionItem = Extract<MentionItem, { origin: 'external' }>;

/** The external card shape carried by {@link MentionCard}. */
type ExternalMentionCard = Extract<MentionCard, { kind: 'external' }>;

/**
 * Project a connected `@`-picker choice into an optimistic client-side mention card.
 *
 * @remarks
 * Keeps unsaved selections previewable in the active editor with zero server writes before the
 * author commits the prose.
 *
 * @param item - The external item selected in the picker.
 * @param orgId - The active organization id.
 * @returns An external mention card carrying the picker's metadata.
 */
export function mentionCardFromExternalChoice(
  item: ExternalMentionItem,
  orgId: string,
): ExternalMentionCard {
  return {
    kind: 'external',
    url: item.url,
    resource: {
      id: item.id as ExternalMentionCard['resource']['id'],
      organizationId: orgId as ExternalMentionCard['resource']['organizationId'],
      provider: item.provider,
      canonicalKey: item.id,
      canonicalUrl: item.url,
      externalId: null,
      resourceType: item.resourceType,
      title: item.title,
      description: null,
      siteName: null,
      iconUrl: item.iconUrl,
      thumbnailUrl: null,
      mimeType: null,
      ownerLabel: item.subtitle,
      externalUpdatedAt: item.modifiedAt,
      unfurlStatus: 'ok',
      fetchedAt: null,
    },
  };
}

/** The batched hydrate response, as the RPC returns it. */
type MentionHydrateResponse = Readonly<MentionHydrateOut>;

/** What the provider exposes to the chips beneath it. */
interface MentionHydrationValue {
  readonly cards: ReadonlyMap<string, MentionCard>;
  readonly register: (ref: MentionRef) => void;
  readonly seed: (ref: MentionRef, card: MentionCard) => void;
  readonly pending: boolean;
}

const MentionHydrationContext = createContext<MentionHydrationValue | undefined>(undefined);

/** Props for {@link MentionHydrationProvider}. */
export interface MentionHydrationProviderProps {
  readonly orgId: string;
  readonly children: React.ReactNode;
}

/**
 * Collect the references rendered beneath it and resolve them in one batch.
 *
 * @returns The provider.
 */
export default function MentionHydrationProvider({
  orgId,
  children,
}: MentionHydrationProviderProps): React.JSX.Element {
  const [refs, setRefs] = useState<readonly MentionRef[]>([]);
  const [seededCards, setSeededCards] = useState<ReadonlyMap<string, MentionCard>>(() => new Map());

  const register = useCallback((ref: MentionRef) => {
    setRefs((current) =>
      current.some((existing) => mentionRefKey(existing) === mentionRefKey(ref))
        ? current
        : [...current, ref],
    );
  }, []);

  const seed = useCallback((ref: MentionRef, card: MentionCard) => {
    const key = mentionRefKey(ref);
    setSeededCards((current) => {
      const next = new Map(current);
      next.set(key, card);
      return next;
    });
  }, []);

  // Sorted, so two surfaces holding the same references in different orders share one cache entry
  // rather than fetching the same batch twice.
  const batchKey = useMemo(() => refs.map(mentionRefKey).sort().join('|'), [refs]);

  const hydrateQ = useApiQuery(
    apiQueryOptions<MentionHydrateResponse>(
      queryKeys.mentionHydrate(orgId, batchKey),
      () =>
        api.v1.orgs[':orgId'].mentions.hydrate.$post({
          param: { orgId },
          json: { refs: refs.slice(0, 50) },
        }),
      'Could not load this preview.',
      { enabled: refs.length > 0, staleTime: STALE.standard },
    ),
  );

  const value = useMemo<MentionHydrationValue>(() => {
    const cards = new Map<string, MentionCard>(seededCards);
    for (const card of hydrateQ.data?.items ?? []) {
      const ref: MentionRef =
        card.kind === 'entity'
          ? { kind: 'entity', entityKind: card.entityKind, entityId: card.entityId }
          : { kind: 'external', url: card.url };
      const key = mentionRefKey(ref);
      // Keep an optimistic picker preview until the server returns resolved metadata.
      if (!cards.has(key) || card.kind === 'entity' || card.resource.unfurlStatus === 'ok') {
        cards.set(key, card);
      }
    }
    return { cards, register, seed, pending: hydrateQ.isPending && refs.length > 0 };
  }, [hydrateQ.data, hydrateQ.isPending, refs.length, register, seed, seededCards]);

  return (
    <MentionHydrationContext.Provider value={value}>{children}</MentionHydrationContext.Provider>
  );
}

/** What a chip knows about its own preview. */
export interface MentionCardState {
  /** The resolved card, once the batch has answered. */
  readonly card: MentionCard | undefined;
  /** True while the surrounding batch is still in flight. */
  readonly pending: boolean;
}

/**
 * Read one reference's resolved card, registering it for the next batch if it is new.
 *
 * @param ref - The reference this chip renders.
 * @returns The card once resolved, and whether the batch is still in flight.
 */
export function useMentionCard(ref: MentionRef): MentionCardState {
  const context = useContext(MentionHydrationContext);
  const key = mentionRefKey(ref);

  // Registering during render would be a side effect in the wrong phase; chips call this from an
  // effect via the returned `register`. A surface with no provider simply shows no preview, which
  // is the right behavior for a chip rendered outside a document.
  return {
    card: context?.cards.get(key),
    pending: context?.pending ?? false,
  };
}

/** Register a reference with the surrounding batch. Safe to call when there is no provider. */
export function useRegisterMention(): (ref: MentionRef) => void {
  const context = useContext(MentionHydrationContext);
  return context?.register ?? noop;
}

/** Seed an optimistic card into the surrounding provider. Safe to call with no provider. */
export function useSeedMentionCard(): (ref: MentionRef, card: MentionCard) => void {
  const context = useContext(MentionHydrationContext);
  return context?.seed ?? noopSeed;
}

function noop(): void {
  // A chip outside a hydration provider renders from its stored label and never previews.
}

function noopSeed(): void {
  // An editor outside a hydration provider simply skips optimistic hovercard previews.
}
