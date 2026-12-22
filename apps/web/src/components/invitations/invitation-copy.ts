/**
 * What an invitation says about itself, shared by the sign-in, sign-up and invitation screens.
 */
import type {
  InvitationIntroductionOut,
  InvitationPreviewOut,
} from '@docket/identity-access/member-contract';

/** Someone's first name, which is how the people list refers to them. */
function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}

/** Who invited you, and to what. */
export function invitationHeadline({
  invitedBy,
  organizationName,
}: InvitationIntroductionOut): string {
  return invitedBy === null
    ? `You’re invited to ${organizationName}`
    : `${invitedBy.displayName} invited you to ${organizationName}`;
}

/** What happened to a link that can no longer admit anyone. */
const CLOSED_VERB: Readonly<
  Record<Exclude<InvitationIntroductionOut['status'], 'pending'>, string>
> = {
  accepted: 'was already used',
  expired: 'has expired',
  revoked: 'was canceled',
};

/** What a link that can no longer admit anyone says, or `null` while it still can. */
export function closedInvitationHeadline({
  organizationName,
  status,
}: InvitationIntroductionOut): string | null {
  return status === 'pending'
    ? null
    : `Your invitation to ${organizationName} ${CLOSED_VERB[status]}`;
}

/** Who can send a replacement for a link that no longer works. */
export function askForNewInvitation({ invitedBy }: InvitationIntroductionOut): string {
  return `Ask ${invitedBy?.displayName ?? 'a workspace admin'} for a new one.`;
}

/** What accepting gives this person. */
export function invitationAccess({ asGuest, roleName }: InvitationPreviewOut): string {
  if (asGuest) return 'You’ll join as a guest and see the work shared with you.';
  return roleName === 'Member'
    ? 'You’ll join as a member.'
    : `You’ll join with the ${roleName} role.`;
}

/** The people already there, naming two of them: "Maya, Theo and 4 others". */
export function peopleSummary({ people, peopleCount }: InvitationPreviewOut): string {
  const [first, second] = people.map((person) => firstName(person.displayName));
  if (first === undefined) return '';
  if (second === undefined) return first;
  const others = peopleCount - 2;
  if (others <= 0) return `${first} and ${second}`;
  return `${first}, ${second} and ${String(others)} ${others === 1 ? 'other' : 'others'}`;
}
