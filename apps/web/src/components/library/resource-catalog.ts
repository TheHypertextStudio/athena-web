/**
 * The Library's field catalog: what a workspace resource can be filtered, grouped, and sorted by.
 *
 * @remarks
 * Declared against `SearchResult` rather than a bespoke row type, because the Library is a browse
 * over the same read model the command palette searches. One shape, one endpoint, one visibility
 * filter.
 *
 * The interesting field is `usedIn`. It is multi-valued — a document genuinely serves two
 * initiatives — which is why {@link FieldDescriptor.values} exists at all. Grouping by it fans a
 * row into every container it serves, so the group sizes sum to more than the row count on purpose.
 */
import {
  RESOURCE_PROVIDER_LABEL,
  type ResourceProvider,
} from '@docket/connections/resource-provider-contract';
import { type SearchResult, searchFacetString } from '../../lib/contracts/search';

import type { FieldCatalog, FieldOption } from '@/components/views/field-catalog';

/** The kinds the Library shows: material, not work-tracking. */
export const LIBRARY_KINDS = ['external_resource', 'attachment'] as const;

/**
 * What each Library type is called.
 *
 * @remarks
 * Overrides the shared kind registry, whose values are singular row labels ("Resource") and read
 * wrong as a group heading over eleven of them. The words also carry the distinction the page is
 * built on: a linked resource's body lives elsewhere, an attached one was added by hand. A
 * deliverable is a file posted with a comment or an update.
 */
const LIBRARY_TYPE_LABEL = {
  external_resource: 'Linked',
  attachment: 'Attached',
  deliverable: 'Deliverable',
  document: 'Document',
} satisfies Record<(typeof LIBRARY_KINDS)[number] | 'deliverable' | 'document', string>;

const ATTACHMENT_KIND_LABEL: Record<string, string> = {
  email: 'Email',
  url: 'Web link',
  calendar_event: 'Calendar',
  file: 'Uploaded file',
  athena_email: 'Athena email',
};

/**
 * The display name for a resource provider.
 *
 * @remarks
 * Delegates to the registry exported from `domain packages`, which is derived from `RESOURCE_PROVIDERS`
 * and is therefore total — adding a provider is a compile error there rather than a raw enum value
 * rendered in a menu. A local copy had already drifted from it on two of nine entries.
 */
export function providerLabel(value: string): string {
  return value in RESOURCE_PROVIDER_LABEL
    ? RESOURCE_PROVIDER_LABEL[value as ResourceProvider]
    : value;
}

/** The provider a row came from, or `null` for first-party rows that have none. */
export function providerOf(row: SearchResult): string | null {
  return searchFacetString(row, 'provider');
}

/** Stable source value for provider resources and first-party attachment kinds. */
export function sourceOf(row: SearchResult): string | null {
  const provider = providerOf(row);
  if (provider) return provider;
  const attachmentKind = searchFacetString(row, 'attachmentKind');
  return attachmentKind ? `attachment:${attachmentKind}` : null;
}

/** Display label for one Library source value. */
export function sourceLabel(value: string): string {
  if (!value.startsWith('attachment:')) return providerLabel(value);
  const kind = value.slice('attachment:'.length);
  return ATTACHMENT_KIND_LABEL[kind] ?? kind.replaceAll('_', ' ');
}

/** Every Library type a row is found under. A row not indexed since types existed has its kind. */
export function libraryTypesOf(row: SearchResult): readonly string[] {
  const types = row.facets['libraryTypes'];
  return Array.isArray(types)
    ? types.filter((type): type is string => typeof type === 'string')
    : [row.kind];
}

/** Whether the row's title is the resource's real name or a URL standing in for one. */
export function titleResolved(row: SearchResult): boolean {
  return row.facets['titleResolved'] !== false;
}

/**
 * Build the Library catalog.
 *
 * @remarks
 * `usedIn` options are derived from the loaded page rather than from a separate query: the
 * containers worth filtering by are exactly the ones present in the rows on screen, and deriving
 * them costs nothing. That does mean the chooser lists only what this page references, which is
 * the honest scope for a client-side filter over a paginated list.
 *
 * @param rows - The loaded rows, used to derive the relation options.
 * @returns The catalog the shared toolbar and apply engine both read.
 */
export function buildResourceCatalog(rows: readonly SearchResult[]): FieldCatalog<SearchResult> {
  const containers = new Map<
    string,
    { title: string; kind: SearchResult['usedIn'][number]['kind'] }
  >();
  const providers = new Set<string>();
  for (const row of rows) {
    for (const container of row.usedIn) {
      containers.set(container.id, { title: container.title, kind: container.kind });
    }
    const source = sourceOf(row);
    if (source) providers.add(source);
  }

  const contextRank = { initiative: 0, program: 1, project: 2, team: 3 } as const;
  const containerOptions: readonly FieldOption[] = [...containers.entries()]
    .map(([value, context]) => ({ value, label: context.title, hint: context.kind }))
    .sort((a, b) => contextRank[a.hint] - contextRank[b.hint] || a.label.localeCompare(b.label));

  const providerOptions: readonly FieldOption[] = [...providers]
    .map((value) => ({ value, label: sourceLabel(value) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return [
    {
      key: 'name',
      label: 'Name',
      type: 'text',
      accessor: (row) => row.title,
      sortable: true,
    },
    {
      key: 'type',
      label: 'Type',
      type: 'enum',
      accessor: (row) => row.kind,
      values: libraryTypesOf,
      options: Object.entries(LIBRARY_TYPE_LABEL).map(([value, label]) => ({ value, label })),
      groupable: true,
    },
    {
      key: 'usedIn',
      label: 'Work context',
      emptyGroupLabel: 'Unreferenced',
      type: 'relation',
      // The primary container, which is what a sort on this field orders by.
      accessor: (row) => row.usedIn[0]?.id ?? null,
      values: (row) => row.usedIn.map((container) => container.id),
      options: containerOptions,
      groupable: true,
    },
    {
      key: 'provider',
      label: 'Source',
      type: 'enum',
      accessor: (row) => sourceOf(row),
      options: providerOptions,
      groupable: true,
    },
    {
      key: 'updated',
      label: 'Updated',
      type: 'date',
      accessor: (row) => row.updatedAt,
      sortable: true,
    },
  ];
}
