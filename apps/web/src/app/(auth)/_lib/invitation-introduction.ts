/**
 * `(auth)/_lib/invitation-introduction` — what an invitation says before anyone signs in.
 *
 * @remarks
 * Server-only: it reaches `getServerApi`, which imports `next/headers`.
 */
import type { InvitationIntroductionOut } from '@docket/identity-access/member-contract';

import { invitationToken } from '@/lib/auth-navigation';
import { getServerApi } from '@/lib/query-server';

/** How long an auth screen waits for the introduction before it renders without one. */
const INTRODUCTION_TIMEOUT_MS = 2_000;

/**
 * Read who sent the invitation this visitor is returning to, and which workspace it opens.
 *
 * @param returnPath - The already-validated return path.
 * @returns The introduction, or `null` when there is no invitation or it could not be read. The
 *   screen still works without it, so a failure here never blocks signing in.
 */
export async function readInvitationIntroduction(
  returnPath: string | null,
): Promise<InvitationIntroductionOut | null> {
  const token = invitationToken(returnPath);
  if (token === null) return null;
  try {
    const client = await getServerApi();
    const response = await client.v1.invitations[':token'].introduction.$get(
      { param: { token } },
      { init: { signal: AbortSignal.timeout(INTRODUCTION_TIMEOUT_MS), cache: 'no-store' } },
    );
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}
