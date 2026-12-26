'use client';

/** Restore the viewer's last-used workspace without disagreeing with the server's markup. */
import { useLayoutEffect, useState } from 'react';

import { readLastOrg } from '@/components/app-shell-utils';

/** The last-used workspace, and whether this browser's saved value has been read. */
export interface LastOrg {
  /** The last-used workspace id, or `null` when none is known. */
  readonly lastOrgId: string | null;
  /** `false` until storage has been read for this account. Never write the preference before then. */
  readonly restored: boolean;
}

/**
 * Read a user's last-used workspace from browser storage after hydration.
 *
 * The first render uses only what the server also knew, the value from the request's cookie.
 * Storage is invisible to the server, so reading it during that render names a different workspace
 * from the one in the HTML and React discards the whole server-rendered page.
 *
 * @param userId - The signed-in account, or `null` while it is unknown.
 * @param serverLastOrgId - The last-used workspace the server read from the request's cookie.
 * @returns the {@link LastOrg} for this render.
 */
export function useLastOrg(userId: string | null, serverLastOrgId: string | null): LastOrg {
  const [stored, setStored] = useState<{
    readonly userId: string;
    readonly orgId: string | null;
  } | null>(null);

  // Before paint, so a browser whose cookie is missing or older never shows the wrong workspace.
  useLayoutEffect(() => {
    setStored(userId ? { userId, orgId: readLastOrg(userId) } : null);
  }, [userId]);

  if (stored?.userId === userId) {
    return { lastOrgId: stored.orgId ?? serverLastOrgId, restored: true };
  }
  return { lastOrgId: serverLastOrgId, restored: false };
}
