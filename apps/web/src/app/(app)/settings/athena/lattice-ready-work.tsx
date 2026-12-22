'use client';

import { Switch } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { SettingRow } from '@/components/settings/setting-row';
import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** Props for {@link LatticeReadyWork}. */
interface LatticeReadyWorkProps {
  /** Whether Athena runs on the person's computer now; the row is hidden while it does not. */
  readonly enabled: boolean;
  /** The saved choice. */
  readonly readyWork: boolean;
}

const LABEL = 'Start tasks agents can pick up';

/** Choose whether a free computer starts work nobody labeled for it. Saves on change. */
export function LatticeReadyWork({
  enabled,
  readyWork,
}: LatticeReadyWorkProps): JSX.Element | null {
  const save = useApiMutation<unknown, boolean>({
    mutationFn: (next) =>
      unwrap(
        () => api.v1.me.athena.lattice.$patch({ json: { readyWork: next } }),
        'Could not change which tasks your computer starts.',
      ),
    invalidateKeys: [queryKeys.latticeConnection()],
  });
  if (!enabled) return null;
  return (
    <SettingRow
      label={LABEL}
      trailing={
        <Switch
          aria-label={LABEL}
          // While a save is in flight the switch shows the choice being saved.
          checked={save.isPending ? save.variables : readyWork}
          disabled={save.isPending}
          onCheckedChange={(next) => {
            save.mutate(next);
          }}
        />
      }
    />
  );
}
