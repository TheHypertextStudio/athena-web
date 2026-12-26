'use client';

/**
 * `settings` — the **Start page** group on the personal Profile page.
 *
 * Reads and updates `HubPreferences.landing` (`'hub' | 'last' | { orgId }`) through the shared
 * `hubPreferences` query key so the authenticated root redirect matches the saved choice.
 */
import type { HubLanding, HubPreferences } from '@docket/planning/hub-preferences-contract';
import { Select } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { useActiveOrg } from '@/components/active-org';
import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useLiveApiQuery } from '@/lib/query';

import { SettingRow } from './setting-row';
import { SettingRowStatus } from './setting-row-status';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';

const HUB_PREFERENCES_POLL_MS = 15_000;
const ORG_VALUE_PREFIX = 'org:';
const LOAD_FALLBACK = 'Could not load your start page preference.';
const SAVE_FALLBACK = 'Could not save your start page preference.';

function encodeLanding(landing: HubLanding | undefined): string {
  if (!landing || landing === 'hub') return 'hub';
  if (landing === 'last') return 'last';
  return `${ORG_VALUE_PREFIX}${landing.orgId}`;
}

function decodeLanding(value: string): HubLanding {
  if (value === 'last') return 'last';
  if (value.startsWith(ORG_VALUE_PREFIX)) {
    return { orgId: value.slice(ORG_VALUE_PREFIX.length) };
  }
  return 'hub';
}

/** The Start page group: where Docket lands when the signed-in user opens `/`. */
export function LandingPreferencesSection(): JSX.Element {
  const { orgs } = useActiveOrg();
  const preferencesQ = useLiveApiQuery(
    apiQueryOptions(queryKeys.hubPreferences(), () => api.v1.hub.preferences.$get(), LOAD_FALLBACK),
    HUB_PREFERENCES_POLL_MS,
  );
  const save = useApiMutation<HubPreferences, HubPreferences>({
    mutationFn: (json) => unwrap(() => api.v1.hub.preferences.$patch({ json }), SAVE_FALLBACK),
    invalidateKeys: [queryKeys.hubPreferences()],
  });

  const activeLanding = save.isPending ? save.variables.landing : preferencesQ.data?.landing;
  const selectedValue = encodeLanding(activeLanding);

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.profileLanding}
      body="rows"
      action={<SettingRowStatus pending={save.isPending} saved={save.isSuccess} />}
    >
      {preferencesQ.isError ? (
        <QueryLoadFailure size="panel" title="Start page preference" query={preferencesQ} />
      ) : (
        <SettingRow
          label="Open Docket to"
          description="Pick your cross-org Today view, the workspace you opened last, or one workspace every time."
          trailing={
            <Select
              aria-label="Open Docket to"
              controlSize="sm"
              className="w-56"
              value={selectedValue}
              disabled={preferencesQ.isPending || save.isPending}
              onChange={(event) => {
                save.mutate({ landing: decodeLanding(event.target.value) });
              }}
            >
              <option value="hub">Today (all workspaces)</option>
              <option value="last">Last opened workspace</option>
              {orgs.map((org) => (
                <option key={org.id} value={`${ORG_VALUE_PREFIX}${org.id}`}>
                  {org.name}
                </option>
              ))}
            </Select>
          }
        />
      )}
    </SettingsGroup>
  );
}
