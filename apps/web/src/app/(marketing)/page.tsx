import { redirect } from 'next/navigation';

import { appHomeUrl, signInUrl } from '@/lib/marketing-links';
import { readServerSession } from '@/lib/server-session';

/** Always evaluate the caller's session cookie dynamically at request time. */
export const dynamic = 'force-dynamic';

/**
 * Application root (`/`) on `app.clearthedocket.com`.
 *
 * Signed-in visitors go directly to Today; unauthenticated visitors go to sign-in.
 * Public marketing lives on `apps/docket-site` (`clearthedocket.com`).
 */
export default async function HomePage(): Promise<never> {
  const session = await readServerSession();
  redirect(session.state === 'authenticated' ? appHomeUrl : signInUrl);
}
