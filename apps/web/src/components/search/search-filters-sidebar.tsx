'use client';

/** Facet and filter sidebar for the authenticated full-page search surface. */
import type { SourceSystemKind } from '@docket/connections/event-contract';
import { Activity, type LucideIcon } from '@docket/ui/icons';
import { Stack } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

import {
  SEARCH_KIND_ICON,
  SEARCH_KIND_LABEL,
  searchSourceLabel,
} from '@/components/command-palette/use-hub-search';
import { DatePicker } from '@/components/date-picker';
import type {
  SearchDocumentFamily,
  SearchDocumentKind,
  SearchFacetSummary,
} from '@/lib/contracts/search';

import type { SearchPageFilters } from './search-url-state';

/** Search facet bucket value reused directly from the search contract. */
export type SearchFacetValue = SearchFacetSummary['values'][number];

/** Workspace option displayed in hub-scoped search filters. */
export interface SearchWorkspaceOption {
  readonly id: string;
  readonly name: string;
}

/** Props for {@link SearchFiltersSidebar}. */
export interface SearchFiltersSidebarProps {
  readonly scope: 'hub' | 'org';
  readonly orgs: readonly SearchWorkspaceOption[];
  readonly filters: SearchPageFilters;
  readonly facets: readonly SearchFacetSummary[];
  readonly onCommit: (patch: Partial<SearchPageFilters>) => void;
}

interface FamilyOption {
  readonly value: SearchDocumentFamily;
  readonly label: string;
  readonly icon: LucideIcon;
}

interface FacetDescriptor {
  readonly field: string;
  readonly title: string;
  readonly selectValues: (filters: SearchPageFilters) => readonly string[];
  readonly labelFor: (value: string) => string;
  readonly patchWith: (current: SearchPageFilters, next: string) => Partial<SearchPageFilters>;
}

interface FilterGroupProps {
  readonly title: string;
  readonly children: ReactNode;
}

interface FilterButtonProps {
  readonly active: boolean;
  readonly icon?: LucideIcon;
  readonly label: string;
  readonly count?: number;
  readonly onClick: () => void;
}

interface FacetFilterProps {
  readonly title: string;
  readonly values: readonly SearchFacetValue[];
  readonly selected: readonly string[];
  readonly labelFor: (value: string) => string;
  readonly onToggle: (value: string) => void;
}

interface DateInputProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

const FAMILY_OPTIONS: readonly FamilyOption[] = [
  { value: 'work', label: 'Work', icon: SEARCH_KIND_ICON.task },
  { value: 'people', label: 'People', icon: SEARCH_KIND_ICON.member },
  { value: 'content', label: 'Content', icon: SEARCH_KIND_ICON.comment },
  { value: 'activity', label: 'Activity', icon: Activity },
];

const FACET_DESCRIPTORS: readonly FacetDescriptor[] = [
  {
    field: 'kind',
    title: 'Kind',
    selectValues: (filters) => filters.kinds,
    labelFor: (value) => SEARCH_KIND_LABEL[value as SearchDocumentKind],
    patchWith: (filters, value) => ({
      kinds: toggleValue(filters.kinds, value as SearchDocumentKind),
    }),
  },
  {
    field: 'source',
    title: 'Source',
    selectValues: (filters) => filters.sources,
    labelFor: searchSourceLabel,
    patchWith: (filters, value) => ({
      sources: toggleValue(filters.sources, value as SourceSystemKind),
    }),
  },
  {
    field: 'owner',
    title: 'Owner',
    selectValues: (filters) => filters.ownerIds,
    labelFor: identityFacetLabel,
    patchWith: (filters, value) => ({ ownerIds: toggleValue(filters.ownerIds, value) }),
  },
  {
    field: 'assignee',
    title: 'Assignee',
    selectValues: (filters) => filters.assigneeIds,
    labelFor: identityFacetLabel,
    patchWith: (filters, value) => ({ assigneeIds: toggleValue(filters.assigneeIds, value) }),
  },
  {
    field: 'label',
    title: 'Label',
    selectValues: (filters) => filters.labelIds,
    labelFor: identityFacetLabel,
    patchWith: (filters, value) => ({ labelIds: toggleValue(filters.labelIds, value) }),
  },
  {
    field: 'status',
    title: 'Status',
    selectValues: (filters) => filters.statuses,
    labelFor: searchSourceLabel,
    patchWith: (filters, value) => ({ statuses: toggleValue(filters.statuses, value) }),
  },
  {
    field: 'health',
    title: 'Health',
    selectValues: (filters) => filters.healths,
    labelFor: searchSourceLabel,
    patchWith: (filters, value) => ({ healths: toggleValue(filters.healths, value) }),
  },
];

/** Render family, workspace, facet, and date-window filters for the search page. */
export function SearchFiltersSidebar({
  scope,
  orgs,
  filters,
  facets,
  onCommit,
}: SearchFiltersSidebarProps): JSX.Element {
  return (
    <aside className="flex min-w-0 flex-col gap-4">
      <FilterGroup title="Family">
        <div className="grid grid-cols-2 gap-2 @4xl:grid-cols-1">
          {FAMILY_OPTIONS.map((option) => (
            <FilterButton
              key={option.value}
              active={filters.families.includes(option.value)}
              icon={option.icon}
              label={option.label}
              onClick={() => {
                onCommit({ families: toggleValue(filters.families, option.value) });
              }}
            />
          ))}
        </div>
      </FilterGroup>

      {scope === 'hub' && orgs.length > 1 ? (
        <FilterGroup title="Workspace">
          <Stack gap={1}>
            {orgs.map((org) => (
              <FilterButton
                key={org.id}
                active={filters.orgIds.includes(org.id)}
                label={org.name}
                onClick={() => {
                  onCommit({ orgIds: toggleValue(filters.orgIds, org.id) });
                }}
              />
            ))}
          </Stack>
        </FilterGroup>
      ) : null}

      {FACET_DESCRIPTORS.map((descriptor) => (
        <FacetFilter
          key={descriptor.field}
          title={descriptor.title}
          values={facets.find((facet) => facet.field === descriptor.field)?.values ?? []}
          selected={descriptor.selectValues(filters)}
          labelFor={descriptor.labelFor}
          onToggle={(value) => {
            onCommit(descriptor.patchWith(filters, value));
          }}
        />
      ))}

      <FilterGroup title="Window">
        <Stack gap={2}>
          <DateInput
            label="From"
            value={filters.fromDate}
            onChange={(value) => {
              onCommit({ fromDate: value });
            }}
          />
          <DateInput
            label="To"
            value={filters.toDate}
            onChange={(value) => {
              onCommit({ toDate: value });
            }}
          />
        </Stack>
      </FilterGroup>
    </aside>
  );
}

function FilterGroup({ title, children }: FilterGroupProps): JSX.Element {
  return (
    <section className="min-w-0">
      <h2 className="text-on-surface-variant text-body-medium-emphasized mb-2">{title}</h2>
      {children}
    </section>
  );
}

function FilterButton({
  active,
  icon: Icon,
  label,
  count,
  onClick,
}: FilterButtonProps): JSX.Element {
  const className = active
    ? 'bg-primary-container text-on-primary-container text-label-large flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-left'
    : 'bg-surface-container-low text-on-surface hover:bg-surface-container text-label-large flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-left';
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={className}>
      {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined ? <span className="shrink-0 tabular-nums">{count}</span> : null}
    </button>
  );
}

function FacetFilter({
  title,
  values,
  selected,
  labelFor,
  onToggle,
}: FacetFilterProps): JSX.Element | null {
  if (values.length === 0 && selected.length === 0) return null;
  const merged: SearchFacetValue[] = [
    ...values,
    ...selected
      .filter((value) => !values.some((facet) => facet.value === value))
      .map((value) => ({ value, label: labelFor(value), count: 0 })),
  ];
  return (
    <FilterGroup title={title}>
      <Stack gap={1}>
        {merged.map((value) => (
          <FilterButton
            key={value.value}
            active={selected.includes(value.value)}
            label={labelFor(value.value)}
            count={value.count}
            onClick={() => {
              onToggle(value.value);
            }}
          />
        ))}
      </Stack>
    </FilterGroup>
  );
}

function DateInput({ label, value, onChange }: DateInputProps): JSX.Element {
  return (
    <div className="grid gap-1">
      <span className="text-on-surface-variant text-label-large">{label}</span>
      <DatePicker
        ariaLabel={label}
        placeholder="Any day"
        triggerVariant="secondary"
        value={value === '' ? null : value}
        onChange={(next) => {
          onChange(next ?? '');
        }}
      />
    </div>
  );
}

function toggleValue<T extends string>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function identityFacetLabel(value: string): string {
  return value;
}
