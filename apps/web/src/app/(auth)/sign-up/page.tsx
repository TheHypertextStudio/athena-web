import { env } from '@docket/env/web';
import type { JSX } from 'react';

import { readInvitationIntroduction } from '../_lib/invitation-introduction';
import {
  type AuthScreenSearchParams,
  readReturnPath,
  redirectAuthenticatedVisitor,
} from '../_lib/server-entry-guard';

import { AtprotoSignUp } from './atproto-sign-up';
import { SignUpClient } from './sign-up-client';

/** Chrome's origin-trial token for the Email Verification Protocol on this origin, if registered. */
const EMAIL_VERIFICATION_TRIAL_TOKEN = env.NEXT_PUBLIC_EMAIL_VERIFICATION_TRIAL_TOKEN;

/**
 * `/sign-up` — the server half: bounce an already-authenticated visitor before anything renders.
 *
 * @remarks
 * Same split, and the same guard, as `/sign-in`'s: the passkey registration ceremony is irreducibly
 * client-side and lives in {@link SignUpClient}, while {@link redirectAuthenticatedVisitor} decides
 * on the server — before any markup exists — whether this person belongs on an account-creation
 * form at all.
 *
 * This route is the one the measured defect hurt most. The landing page's primary CTA pointed at
 * `/sign-up` for the first ~345ms of every load — the window before the client session read
 * settled — so a signed-in person clicking at normal speed landed here, watched the form paint at
 * ~31ms, and was only bounced to `/today` at ~484ms. The CTA now points at `/open`, and this guard
 * closes the direct-navigation half of the same hole.
 *
 * @param props - The route's `searchParams` promise.
 * @returns The account-creation screen, for anyone who should still be seeing it.
 */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: AuthScreenSearchParams;
}): Promise<JSX.Element> {
  await redirectAuthenticatedVisitor(searchParams);
  const returnPath = await readReturnPath(searchParams);
  const invitation = await readInvitationIntroduction(returnPath);
  // Back from an ATProto server with an account Docket doesn't know: the name is all that's left.
  if ((await searchParams)['with'] === 'atproto') {
    return <AtprotoSignUp returnPath={returnPath} invitation={invitation} />;
  }
  return (
    <>
      {/* React hoists this into <head>, where Chrome reads origin-trial tokens. */}
      {EMAIL_VERIFICATION_TRIAL_TOKEN ? (
        <meta httpEquiv="origin-trial" content={EMAIL_VERIFICATION_TRIAL_TOKEN} />
      ) : null}
      <SignUpClient returnPath={returnPath} invitation={invitation} />
    </>
  );
}
