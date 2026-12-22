'use client';

import { Field, Select } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { SettingRowStatus } from '@/components/settings/setting-row-status';
import { useCanManageOrg } from '@/components/settings/use-can-manage-org';
import { api } from '@/lib/api';
import type { AgentPickup, WorkspaceSettingsOut } from '@/lib/contracts/organization';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** Props for {@link AgentPickupSetting}. */
interface AgentPickupSettingProps {
  readonly orgId: string;
  /** The saved choice. */
  readonly value: AgentPickup;
}

/** Choose which tasks an agent may take without being delegated them. Saves on change. */
export function AgentPickupSetting({ orgId, value }: AgentPickupSettingProps): JSX.Element {
  const { canManage, loading } = useCanManageOrg(orgId);
  const save = useApiMutation<WorkspaceSettingsOut, AgentPickup>({
    mutationFn: (agentPickup) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].settings['work-structure'].$patch({
            param: { orgId },
            json: { agentPickup },
          }),
        'Could not save which tasks agents can pick up.',
      ),
    invalidateKeys: [queryKeys.settings(orgId, 'work-structure')],
  });
  // While a save is in flight the control shows the choice being saved.
  const shown = save.isPending ? save.variables : value;
  return (
    <>
      <Field label="Tasks agents can pick up" className="max-w-xs">
        <Select
          aria-label="Tasks agents can pick up"
          value={shown}
          disabled={loading || !canManage || save.isPending}
          onChange={(event) => {
            save.mutate(event.target.value === 'unassigned' ? 'unassigned' : 'labeled');
          }}
        >
          <option value="labeled">Labeled agent-ready</option>
          <option value="unassigned">Unassigned, with a description</option>
        </Select>
      </Field>
      <SettingRowStatus pending={save.isPending} saved={save.isSuccess} />
    </>
  );
}
