/** Normalize discovery metadata without retaining arbitrary row properties or provider prose. */
import type { NotionWorkspaceProperty, NotionWorkspaceSource } from '../workspace/contract';

/** Narrow untrusted provider JSON to a plain record. */
export function discoveryRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Read a string without guessing a value for another provider type. */
export function discoveryString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Extract human-readable title text, not a full row/body or hidden field values. */
export function discoveryTitle(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((part: unknown) => {
      const item = discoveryRecord(part);
      return (
        discoveryString(item['plain_text']) ??
        discoveryString(discoveryRecord(item['text'])['content']) ??
        ''
      );
    })
    .join('');
}

/** Preserve an inaccessible known identity, explicitly distinct from an empty source. */
export function unavailableNotionSource(sourceId: string): NotionWorkspaceSource {
  return {
    sourceId,
    databaseId: null,
    title: 'Unavailable source',
    candidateKinds: [],
    access: 'unavailable',
    schemaState: 'unavailable',
    properties: [],
    layout: 'unsupported',
    records: { state: 'unavailable', items: [], nextCursor: null },
    views: { state: 'unavailable', items: [], nextCursor: null },
    templates: { state: 'unavailable', items: [], nextCursor: null },
  };
}

/** Option IDs keep status semantics available for explicit, lossless mapping later. */
function propertyOptions(value: Record<string, unknown>): NotionWorkspaceProperty['options'] {
  const groups = new Map<string, string>();
  if (Array.isArray(value['groups'])) {
    for (const raw of value['groups']) {
      const group = discoveryRecord(raw);
      if (!Array.isArray(group['option_ids'])) continue;
      for (const id of group['option_ids'])
        if (typeof id === 'string') groups.set(id, discoveryString(group['name']) ?? '');
    }
  }
  if (!Array.isArray(value['options'])) return [];
  return value['options'].flatMap((raw: unknown) => {
    const option = discoveryRecord(raw);
    const id = discoveryString(option['id']);
    return id === null
      ? []
      : [
          {
            id,
            name: typeof option['name'] === 'string' ? option['name'] : '',
            group: groups.get(id) ?? null,
          },
        ];
  });
}

/** Normalize one stable property identity; malformed definitions stay visibly incomplete. */
export function discoveryProperty(name: string, raw: unknown): NotionWorkspaceProperty | null {
  const property = discoveryRecord(raw);
  const id = discoveryString(property['id']);
  const type = discoveryString(property['type']);
  if (!id || !type) return null;
  const definition = discoveryRecord(property[type]);
  const targetSourceId = discoveryString(definition['data_source_id']);
  if (type === 'relation' && !targetSourceId) return null;
  const writable = new Set([
    'title',
    'rich_text',
    'number',
    'checkbox',
    'select',
    'multi_select',
    'status',
    'date',
    'people',
    'relation',
    'url',
    'email',
    'phone_number',
    'files',
  ]);
  return {
    id,
    name,
    type,
    readOnly: !writable.has(type),
    relation: targetSourceId
      ? {
          targetSourceId,
          syncedPropertyId: discoveryString(
            discoveryRecord(definition['dual_property'])['synced_property_id'],
          ),
        }
      : null,
    options: propertyOptions(definition),
  };
}

/** Provider truncation is independent of ordinary has_more pagination. */
export function discoveryHasGaps(response: Record<string, unknown>): boolean {
  return discoveryRecord(response['request_status'])['type'] === 'incomplete';
}

/** Only an explicit terminal response without integrity gaps can complete a census. */
export function discoveryListComplete(
  response: Record<string, unknown>,
  hasGaps: boolean,
): boolean {
  return (
    response['has_more'] === false &&
    discoveryString(response['next_cursor']) === null &&
    !hasGaps &&
    !discoveryHasGaps(response)
  );
}
