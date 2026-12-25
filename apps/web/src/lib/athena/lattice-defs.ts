/** Typed reads and writes for the person's own computers, shared by Settings and stopped work. */
import { api } from '@/lib/api';
import { apiQueryOptions, STALE, unwrap } from '@/lib/query-core';
import { queryKeys } from '@/lib/query-keys';

import { adaptAthenaDetail } from './api-adapter';
import type { PersonalAthenaSessionDetail } from './presentation';

/**
 * Every computer on the person's Lovelace account, with how each one is right now.
 *
 * @param enabled - Whether to ask. Each read is a gateway round trip, so ask only when it is shown.
 */
export function latticeDevicesDef(enabled = true) {
  return apiQueryOptions(
    queryKeys.latticeDevices(),
    () => api.v1.me.athena.lattice.devices.$get(),
    'Could not load your computers.',
    { staleTime: STALE.volatile, enabled },
  );
}

/**
 * Send stopped work to one computer, which also becomes the one Athena uses from now on.
 *
 * @param sessionId - The stopped work.
 * @param deviceId - The computer to send it to.
 * @returns the new run.
 */
export async function sendStoppedWork(
  sessionId: string,
  deviceId: string,
): Promise<PersonalAthenaSessionDetail> {
  const detail = await unwrap(
    () =>
      api.v1.me.athena.sessions[':id'].resends.$post({
        param: { id: sessionId },
        json: { deviceId },
      }),
    'Could not send this work.',
  );
  return adaptAthenaDetail(detail);
}
