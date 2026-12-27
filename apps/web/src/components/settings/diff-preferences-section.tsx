'use client';

/**
 * `settings` — the **Activity & diffs** group on the personal Profile page.
 *
 * Reads and updates `HubPreferences.diffStyle` (`'inline' | 'unified'`) through the shared
 * `hubPreferences` query key so every text diff across web and mobile uses the saved default while
 * still allowing individual diffs to switch locally.
 */
import type { HubPreferences, TextDiffStyle } from '@docket/planning/hub-preferences-contract';
import { ControlGroup, ExclusiveChoice, type ExclusiveChoiceItem } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useLiveApiQuery } from '@/lib/query';

import { SettingRow } from './setting-row';
import { SettingRowStatus } from './setting-row-status';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';

const HUB_PREFERENCES_POLL_MS = 15_000;
const LOAD_FALLBACK = 'Could not load your diff preferences.';
const SAVE_FALLBACK = 'Could not save your diff preferences.';

function resolveDiffStyle(
  persisted: TextDiffStyle | undefined,
  pendingPatch: HubPreferences | undefined,
): TextDiffStyle {
  return pendingPatch?.diffStyle ?? persisted ?? 'inline';
}

/** The Activity & diffs group: default text diff layout for the signed-in user. */
export function DiffPreferencesSection(): JSX.Element {
  const preferencesQ = useLiveApiQuery(
    apiQueryOptions(queryKeys.hubPreferences(), () => api.v1.hub.preferences.$get(), LOAD_FALLBACK),
    HUB_PREFERENCES_POLL_MS,
  );
  const save = useApiMutation<HubPreferences, HubPreferences>({
    mutationFn: (json) => unwrap(() => api.v1.hub.preferences.$patch({ json }), SAVE_FALLBACK),
    invalidateKeys: [queryKeys.hubPreferences()],
  });

  const disabled = preferencesQ.isPending || save.isPending;
  const activeStyle = resolveDiffStyle(
    preferencesQ.data?.diffStyle,
    save.isPending ? save.variables : undefined,
  );
  const items: readonly ExclusiveChoiceItem[] = [
    { value: 'inline', label: 'Inline', disabled },
    { value: 'unified', label: 'Line-by-line', disabled },
  ];

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.profileDiffs}
      body="rows"
      action={<SettingRowStatus pending={save.isPending} saved={save.isSuccess} />}
    >
      {preferencesQ.isError ? (
        <QueryLoadFailure size="panel" title="Activity & diffs" query={preferencesQ} />
      ) : (
        <SettingRow
          label="Text diff style"
          description="Default layout for descriptions and other long text changes. Code blocks stay line-by-line, and you can switch any diff individually."
          trailing={
            <ControlGroup controlSize="sm">
              <ExclusiveChoice
                label="Text diff style"
                value={activeStyle}
                items={items}
                onValueChange={(next) => {
                  if (next === 'inline' || next === 'unified') {
                    save.mutate({ diffStyle: next });
                  }
                }}
              />
            </ControlGroup>
          }
        />
      )}
    </SettingsGroup>
  );
}
