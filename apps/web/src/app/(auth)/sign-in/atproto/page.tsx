import type { JSX } from 'react';

import {
  type AuthScreenSearchParams,
  redirectAuthenticatedVisitor,
} from '../../_lib/server-entry-guard';

import { AtprotoSignInStep } from './atproto-sign-in-step';

/** Props for {@link AtprotoSignInPage}. */
interface AtprotoSignInPageProps {
  readonly searchParams: AuthScreenSearchParams;
}

/**
 * `/sign-in/atproto` — sign in with an ATProto account, as its own step.
 *
 * @remarks
 * It is a separate step, not a button among the others, because the person has to say where their
 * account lives: a handle, or the server that hosts it. Bluesky is one such server among many. The
 * server guard is the same one `/sign-in` runs, so a signed-in visitor never sees this screen.
 *
 * @param props - The route's `searchParams` promise.
 * @returns The step, for anyone who should still be seeing it.
 */
export default async function AtprotoSignInPage({
  searchParams,
}: AtprotoSignInPageProps): Promise<JSX.Element> {
  await redirectAuthenticatedVisitor(searchParams);
  return <AtprotoSignInStep />;
}
