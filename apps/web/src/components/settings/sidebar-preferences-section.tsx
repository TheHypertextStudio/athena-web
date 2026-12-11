'use client';

/**
 * `settings` — the **Sidebar** group on the personal Profile page.
 *
 * @remarks
 * Lists every navigation destination in two buckets, Home and Workspace, the same buckets the
 * sidebar draws. A row's switch shows or hides it and its grip reorders it within its bucket. The
 * result is Hub preferences `navigation`, which every client reads: the web sidebar and rail, and
 * the Android Work screen, so arranging it here arranges it everywhere. Required destinations
 * (Today, Search, workspace Settings) keep a switch that cannot be turned off, because Settings is
 * where this arrangement is undone.
 */
import type {
  HubPreferences,
  NavigationPreferences,
} from '@docket/planning/hub-preferences-contract';
import {
  DragHandle,
  REQUIRED_DESTINATION_IDS,
  resolveNavigationCatalog,
  type NavigationDestinationId,
  type ResolvedNavigationDestination,
} from '@docket/ui/components';
import { type ReorderableBinding, useReorderable, useVocabulary } from '@docket/ui/hooks';
import { Switch } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { type JSX, useMemo } from 'react';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useLiveApiQuery } from '@/lib/query';

import { QueryLoadFailure } from '@/components/feedback';
import { SettingRowStatus } from './setting-row-status';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';

/** How often the preference read refreshes while the Profile page is on screen. */
const HUB_PREFERENCES_POLL_MS = 15_000;

const LOAD_FALLBACK = 'Could not load your sidebar.';
const SAVE_FALLBACK = 'Could not save your sidebar.';

/** Placeholder workspace id: the settings list shows every destination as enabled. */
const ANY_WORKSPACE = 'settings';

/** The two buckets the sidebar draws; order only means something inside one. */
const BUCKETS = [
  { group: 'home', label: 'Home' },
  { group: 'workspace', label: 'Workspace' },
] as const;

/** Props for {@link SidebarBucket}. */
interface SidebarBucketProps {
  readonly label: string;
  readonly destinations: readonly ResolvedNavigationDestination[];
  readonly hidden: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onToggle: (id: NavigationDestinationId, shown: boolean) => void;
  readonly onReorder: (id: string, toIndex: number) => void;
}

/** Props for {@link SidebarDestinationRow}. */
interface SidebarDestinationRowProps {
  readonly destination: ResolvedNavigationDestination;
  readonly shown: boolean;
  readonly disabled: boolean;
  readonly reorder: ReorderableBinding;
  readonly onToggle: (id: NavigationDestinationId, shown: boolean) => void;
}

/** The stored arrangement, or the one a save in flight is about to store. */
function effectiveNavigation(
  persisted: NavigationPreferences | undefined,
  pending: HubPreferences | undefined,
): NavigationPreferences {
  return { ...persisted, ...pending?.navigation };
}

/** Move `id` to `toIndex` within `ids`, returning a new array. */
function moved(ids: readonly string[], id: string, toIndex: number): string[] {
  const next = ids.filter((candidate) => candidate !== id);
  next.splice(toIndex, 0, id);
  return next;
}

/** One destination: grip, icon, name, and whether it shows. */
function SidebarDestinationRow({
  destination,
  shown,
  disabled,
  reorder,
  onToggle,
}: SidebarDestinationRowProps): JSX.Element {
  const item = reorder.itemProps(destination.id);
  const required = REQUIRED_DESTINATION_IDS.has(destination.id);
  const Icon = destination.icon;
  return (
    // The drag props are passed one by one because docket-ui/no-app-owned-columnheader cannot see
    // through a spread and treats it as a possible columnheader role.
    <li
      draggable={item.draggable}
      onDragStart={item.onDragStart}
      onDragOver={item.onDragOver}
      onDragLeave={item.onDragLeave}
      onDrop={item.onDrop}
      onDragEnd={item.onDragEnd}
      data-drop-edge={item['data-drop-edge']}
      data-dragging={item['data-dragging']}
      data-grabbed={item['data-grabbed']}
      className={cn(
        'bg-surface-container-low relative flex items-center gap-3 rounded-lg px-3 py-2',
        'data-[drop-edge=above]:before:bg-primary data-[drop-edge=above]:before:absolute data-[drop-edge=above]:before:inset-x-3 data-[drop-edge=above]:before:-top-px data-[drop-edge=above]:before:h-0.5 data-[drop-edge=above]:before:rounded-full',
        'data-[drop-edge=below]:after:bg-primary data-[drop-edge=below]:after:absolute data-[drop-edge=below]:after:inset-x-3 data-[drop-edge=below]:after:-bottom-px data-[drop-edge=below]:after:h-0.5 data-[drop-edge=below]:after:rounded-full',
        'data-grabbed:ring-primary data-dragging:opacity-40 data-grabbed:ring-2',
        item.className,
      )}
    >
      <DragHandle {...reorder.handleProps(destination.id)} />
      <Icon aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />
      <span
        className={cn(
          'text-label-large min-w-0 flex-1 truncate',
          shown ? 'text-on-surface' : 'text-on-surface-variant',
        )}
      >
        {destination.label}
      </span>
      <Switch
        aria-label={`Show ${destination.label} in the sidebar`}
        checked={shown}
        disabled={disabled || required}
        onCheckedChange={(next) => {
          onToggle(destination.id, next);
        }}
      />
    </li>
  );
}

/** One bucket of destinations, reorderable among themselves. */
function SidebarBucket({
  label,
  destinations,
  hidden,
  disabled,
  onToggle,
  onReorder,
}: SidebarBucketProps): JSX.Element {
  const reorder = useReorderable({
    itemIds: destinations.map((destination) => destination.id),
    onReorder,
    describeItem: (id) => destinations.find((destination) => destination.id === id)?.label ?? id,
    disabled,
  });
  return (
    <section className="flex min-w-0 flex-col gap-2 px-4 py-3">
      <h4 className="text-on-surface-variant text-label-large px-3">{label}</h4>
      <ul className="flex flex-col gap-1">
        {destinations.map((destination) => (
          <SidebarDestinationRow
            key={destination.id}
            destination={destination}
            shown={!hidden.has(destination.id)}
            disabled={disabled}
            reorder={reorder}
            onToggle={onToggle}
          />
        ))}
      </ul>
      <span aria-live="polite" className="sr-only">
        {reorder.liveMessage}
      </span>
    </section>
  );
}

/** Every destination in the person's order, with labels in the workspace vocabulary. */
function useArrangedDestinations(
  navigation: NavigationPreferences,
): readonly ResolvedNavigationDestination[] {
  const initiatives = useVocabulary('initiative', { plural: true });
  const programs = useVocabulary('program', { plural: true });
  const projects = useVocabulary('project', { plural: true });
  const cycles = useVocabulary('cycle', { plural: true });
  const teams = useVocabulary('team', { plural: true });
  return useMemo(
    () =>
      resolveNavigationCatalog({
        activeOrgId: ANY_WORKSPACE,
        personalWorkspace: false,
        vocabulary: { initiatives, programs, projects, cycles, teams },
        // Hidden rows stay listed here so they can be shown again; only the order applies.
        customization: { order: navigation.order },
      }),
    [navigation.order, initiatives, programs, projects, cycles, teams],
  );
}

/** The Sidebar group: which destinations navigation shows, and in what order. */
export function SidebarPreferencesSection(): JSX.Element {
  const preferencesQ = useLiveApiQuery(
    apiQueryOptions(queryKeys.hubPreferences(), () => api.v1.hub.preferences.$get(), LOAD_FALLBACK),
    HUB_PREFERENCES_POLL_MS,
  );
  const save = useApiMutation<HubPreferences, HubPreferences>({
    mutationFn: (json) => unwrap(() => api.v1.hub.preferences.$patch({ json }), SAVE_FALLBACK),
    invalidateKeys: [queryKeys.hubPreferences()],
  });

  const navigation = effectiveNavigation(
    preferencesQ.data?.navigation,
    save.isPending ? save.variables : undefined,
  );
  const destinations = useArrangedDestinations(navigation);
  const hidden = new Set(navigation.hidden ?? []);
  const disabled = preferencesQ.isPending || save.isPending;

  const toggle = (id: NavigationDestinationId, shown: boolean): void => {
    const rest = [...hidden].filter((candidate) => candidate !== id);
    save.mutate({ navigation: { hidden: shown ? rest : [...rest, id] } });
  };
  const reorderIn =
    (group: ResolvedNavigationDestination['group']) =>
    (id: string, toIndex: number): void => {
      const order = BUCKETS.flatMap((bucket) => {
        const ids = destinations
          .filter((destination) => destination.group === bucket.group)
          .map((destination) => destination.id);
        return bucket.group === group ? moved(ids, id, toIndex) : ids;
      });
      save.mutate({ navigation: { order } });
    };

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.profileSidebar}
      action={<SettingRowStatus pending={save.isPending} saved={save.isSuccess} />}
    >
      {preferencesQ.isError ? (
        <QueryLoadFailure size="panel" title="Sidebar" query={preferencesQ} />
      ) : (
        BUCKETS.map((bucket) => (
          <SidebarBucket
            key={bucket.group}
            label={bucket.label}
            destinations={destinations.filter((destination) => destination.group === bucket.group)}
            hidden={hidden}
            disabled={disabled}
            onToggle={toggle}
            onReorder={reorderIn(bucket.group)}
          />
        ))
      )}
    </SettingsGroup>
  );
}
