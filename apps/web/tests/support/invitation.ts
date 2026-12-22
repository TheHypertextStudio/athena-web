import type { InvitationIntroductionOut } from '@docket/identity-access/member-contract';

/** What a signed-out visitor is told about Maya's invitation to Acme Corp. */
export function introduction(
  overrides: Partial<InvitationIntroductionOut> = {},
): InvitationIntroductionOut {
  return {
    organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW' as InvitationIntroductionOut['organizationId'],
    organizationName: 'Acme Corp',
    organizationAvatar: null,
    invitedBy: { displayName: 'Maya Chen', avatar: null },
    status: 'pending',
    ...overrides,
  };
}
