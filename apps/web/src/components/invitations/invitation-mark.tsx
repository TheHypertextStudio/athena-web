import type { InvitationIntroductionOut } from '@docket/identity-access/member-contract';
import { ActorAvatar, WorkspaceAvatar } from '@docket/ui/components';
import type { JSX } from 'react';

/** The inviter's avatar matches the workspace avatar beside it. */
const INVITER_AVATAR_SIZE = 64;

/** Props for {@link InvitationMark}. */
export interface InvitationMarkProps {
  readonly invitation: InvitationIntroductionOut;
}

/** The person who sent the invitation beside the workspace it opens. */
export function InvitationMark({ invitation }: InvitationMarkProps): JSX.Element {
  return (
    <div className="flex gap-2" aria-hidden="true">
      {invitation.invitedBy === null ? null : (
        <ActorAvatar
          kind="human"
          name={invitation.invitedBy.displayName}
          avatarUrl={invitation.invitedBy.avatar}
          size={INVITER_AVATAR_SIZE}
        />
      )}
      <WorkspaceAvatar
        id={invitation.organizationId}
        name={invitation.organizationName}
        avatarUrl={invitation.organizationAvatar}
        size="large"
      />
    </div>
  );
}
