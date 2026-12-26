import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { appHomeUrl, signInUrl } from '@/lib/marketing-links';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import { getServerApi } from '@/lib/query-server';
import { LAST_ORG_COOKIE_NAME, resolveLandingPath } from '@/lib/resolve-landing-path';
import { readServerSession } from '@/lib/server-session';

/** Always evaluate the caller's session cookie dynamically at request time. */
export const dynamic = 'force-dynamic';

/** Resolve the authenticated root redirect from Hub preferences with a safe fallback to `/today`. */
async function authenticatedLandingUrl(): Promise<string> {
  try {
    const api = await getServerApi();
    const [prefsRes, orgsRes, cookieStore] = await Promise.all([
      api.v1.hub.preferences.$get(),
      fetchAllOrganizations(api),
      cookies(),
    ]);
    if (!prefsRes.ok || !orgsRes.ok) return appHomeUrl;
    const prefs = await prefsRes.json();
    if (!prefs.landing || prefs.landing === 'hub') return appHomeUrl;
    const orgsPage = await orgsRes.json();
    const lastOrgRaw = cookieStore.get(LAST_ORG_COOKIE_NAME)?.value ?? null;
    const lastOrgId = lastOrgRaw ? decodeURIComponent(lastOrgRaw) : null;
    return resolveLandingPath({
      landing: prefs.landing,
      lastOrgId,
      accessibleOrgIds: new Set(orgsPage.items.map((org) => org.id)),
    });
  } catch {
    return appHomeUrl;
  }
}

/**
 * Application root (`/`) on `app.clearthedocket.com`.
 *
 * Signed-in visitors go to their configured landing surface (default `/today`);
 * unauthenticated visitors go to sign-in.
 */
export default async function HomePage(): Promise<never> {
  const session = await readServerSession();
  redirect(session.state === 'authenticated' ? await authenticatedLandingUrl() : signInUrl);
}
