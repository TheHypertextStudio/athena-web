/**
 * The local wave of the `@` picker: Docket entities the caller can already see.
 *
 * @remarks
 * Answers from `search_document` alone, with no provider call and no network, because this wave
 * has one job — be on screen before the user notices they typed. The external wave is a separate
 * request precisely so a slow provider can never hold this one back.
 *
 * Permission filtering is delegated wholesale to {@link searchWorkspace} and
 * {@link loadRecentDocuments}. Nothing in this module writes its own `WHERE` over
 * `search_document`.
 */
import { mentionRefKey, type MentionEntityKind, type MentionItem } from '../contracts/mention';
import { ExternalResourceType, ResourceProvider } from '@docket/connections/resource-contract';
import { type SearchDocumentKind, type SearchOut } from '../contracts/search';

import { loadRecentDocuments, searchWorkspace, type SearchCaller } from '../search/query';
import { loadMentionUsageMap, type MentionUsageEntry } from './mention-usage';

/**
 * The entity kinds worth offering in a mention picker.
 *
 * @remarks
 * Narrower than the full search taxonomy, and the omissions are deliberate. `label` and
 * `saved_view` are not things anyone points at mid-sentence, `activity` is an event rather than a
 * referent, and `organization` is the container the reference already lives in. Each would cost a
 * row in the one surface where menu space is scarcest.
 */
export const MENTIONABLE_KINDS: readonly SearchDocumentKind[] = [
  'task',
  'project',
  'program',
  'initiative',
  'milestone',
  'cycle',
  'member',
  'team',
  'agent_session',
  'comment',
  'update',
  'external_resource',
];

/**
 * Map a search kind onto the mention taxonomy.
 *
 * @remarks
 * The two enums agree on almost every name; `member` is the exception, because search names the
 * membership while a mention points at the Actor. Anything unmapped is simply not mentionable, and
 * returning undefined drops it from the picker rather than inventing a kind for it.
 */
function mentionEntityKindFor(kind: SearchDocumentKind): MentionEntityKind | undefined {
  switch (kind) {
    case 'task':
    case 'project':
    case 'program':
    case 'initiative':
    case 'cycle':
    case 'milestone':
    case 'team':
    case 'comment':
    case 'update':
    case 'agent_session':
      return kind;
    case 'member':
      return 'actor';
    default:
      return undefined;
  }
}

/**
 * Project one search hit into a picker row.
 *
 * @param result - A permission-filtered search hit.
 * @returns The row, or undefined when the hit is not something a mention can point at.
 */
export function toMentionItem(result: SearchOut['items'][number]): MentionItem | undefined {
  if (result.kind === 'external_resource' && result.externalUrl) {
    const ref = { kind: 'external', url: result.externalUrl } as const;
    const provider = ResourceProvider.safeParse(result.facets['provider']).data ?? 'web';
    const resourceType =
      ExternalResourceType.safeParse(result.facets['resourceType']).data ?? 'unknown';
    return {
      origin: 'external',
      id: mentionRefKey(ref),
      ref,
      provider,
      resourceType,
      title: result.title,
      subtitle: null,
      url: result.externalUrl,
      iconUrl: null,
      modifiedAt: result.updatedAt,
      score: result.score,
    };
  }
  const route = result.route;
  if (route.type !== 'entity' && route.type !== 'content') return undefined;

  const searchKind = route.type === 'entity' ? route.entityKind : route.contentKind;
  const entityId = route.type === 'entity' ? route.entityId : route.contentId;
  const entityKind = mentionEntityKindFor(searchKind);
  if (entityKind === undefined) return undefined;

  const ref = { kind: 'entity', entityKind, entityId } as const;
  return {
    origin: 'local',
    id: mentionRefKey(ref),
    ref,
    entityKind,
    title: result.title,
    // The parent's title and nothing else. The index's summary is the entity's description in
    // Markdown, which reads as source code in a one-line row and takes the space the title needs
    // to stay legible. What the row owes the reader is which of two similarly named things this
    // is; the rest belongs to the hovercard.
    subtitle: localSubtitle(entityKind, result),
    href: route.href,
    score: result.score,
  };
}

/**
 * The one line under a local mention: the parent's title, or for a person their `@handle`, which
 * is what tells two Graces apart.
 */
function localSubtitle(entityKind: string, result: SearchOut['items'][number]): string | null {
  return entityKind === 'actor' ? personSubtitle(result.facets) : (result.subject?.title ?? null);
}

/** A person's `@handle` from the member document's facets, or null for people without one. */
function personSubtitle(facets: Readonly<Record<string, unknown>>): string | null {
  const handle = facets['handle'];
  return typeof handle === 'string' && handle.length > 0 ? `@${handle}` : null;
}

/** What the local picker wave needs to answer a keystroke. */
export interface LocalMentionQuery {
  /** Whose permissions the results are filtered against. */
  readonly caller: SearchCaller;
  /** The workspace to look in. */
  readonly orgId: string;
  /** What has been typed after the `@`; empty asks for recents. */
  readonly query: string;
  /** How many rows to return. */
  readonly limit: number;
}

function compareUsage(a: MentionUsageEntry | undefined, b: MentionUsageEntry | undefined): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const recencyDiff = b.lastUsedAt.getTime() - a.lastUsedAt.getTime();
  return recencyDiff !== 0 ? recencyDiff : b.useCount - a.useCount;
}

function sortItemsByUsage(
  items: MentionItem[],
  usageMap: ReadonlyMap<string, MentionUsageEntry>,
): MentionItem[] {
  if (usageMap.size === 0) return items;
  return [...items].sort((left, right) =>
    compareUsage(usageMap.get(left.id), usageMap.get(right.id)),
  );
}

/**
 * Run the local wave: entity search, or recents when nothing has been typed yet.
 *
 * @param input - The caller, the org, the typed query, and how many rows to return.
 * @returns Picker rows, best first, deduped by ref.
 */
export async function searchLocalMentions(input: LocalMentionQuery): Promise<MentionItem[]> {
  const query = input.query.trim();
  const [results, usageMap] = await Promise.all([
    query.length === 0
      ? loadRecentDocuments({
          caller: input.caller,
          orgId: input.orgId,
          kinds: MENTIONABLE_KINDS,
          limit: input.limit,
        })
      : searchWorkspace({
          scope: 'org',
          caller: input.caller,
          orgId: input.orgId,
          activeOrgId: input.orgId,
          params: {
            q: query,
            limit: input.limit,
            surface: 'palette',
            kinds: MENTIONABLE_KINDS,
          },
        }).then((out) => out.items),
    input.caller.kind === 'user'
      ? loadMentionUsageMap(input.caller.userId, input.orgId)
      : Promise.resolve(new Map<string, MentionUsageEntry>()),
  ]);

  const seen = new Set<string>();
  const items: MentionItem[] = [];
  for (const result of results) {
    const item = toMentionItem(result);
    if (item === undefined || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return sortItemsByUsage(items, usageMap);
}
