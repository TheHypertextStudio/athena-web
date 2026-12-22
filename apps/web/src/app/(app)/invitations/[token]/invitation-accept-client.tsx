'use client';

import type { InvitationPreviewOut, MemberOut } from '@docket/identity-access/member-contract';
import { ActorAvatar } from '@docket/ui/components';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
  Surface,
} from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, lazy, type ReactNode, Suspense } from 'react';

import { useAuthenticationInterlock } from '@/components/authentication-interlock';
import { QueryLoadFailure } from '@/components/feedback';
import {
  askForNewInvitation,
  closedInvitationHeadline,
  invitationAccess,
  invitationHeadline,
  peopleSummary,
} from '@/components/invitations/invitation-copy';
import { InvitationMark } from '@/components/invitations/invitation-mark';
import { accountLabel, type LabelledSessionUser } from '@/lib/account-label';
import { api } from '@/lib/api';
import { useAppLocation } from '@/lib/app-location';
import { useSession } from '@/lib/auth-client';
import { onboardingPath, signInReturnPath } from '@/lib/auth-navigation';
import { useAppRouter } from '@/lib/interactions/navigation';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import { UserFacingError } from '@/lib/problem';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';
import { SignOutCleanupError, signOutAndPurge } from '@/lib/sign-out';

/** The page behind the dialog. */
const TodayPage = lazy(() => import('../../today/page'));

/** Props for {@link InvitationDialog}. */
interface InvitationDialogProps {
  /** Close the dialog, or `null` while the only ways on are its buttons. */
  readonly onDismiss: (() => void) | null;
  readonly children: ReactNode;
}

/** The dialog every state of the invitation appears in, over Today. */
function InvitationDialog({ onDismiss, children }: InvitationDialogProps): JSX.Element {
  return (
    <>
      <Suspense fallback={null}>
        <TodayPage />
      </Suspense>
      <Dialog
        open
        onOpenChange={() => {
          onDismiss?.();
        }}
      >
        <DialogContent showClose={false}>{children}</DialogContent>
      </Dialog>
    </>
  );
}

/** Props for {@link InvitationView}. */
interface InvitationViewProps {
  /** Who and what the invitation is about, once it is known. */
  readonly mark?: ReactNode;
  readonly title: ReactNode;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}

/** One state of the invitation: who it is from, what it says, and what to do about it. */
function InvitationView({
  mark,
  title,
  description,
  children,
  actions,
}: InvitationViewProps): JSX.Element {
  return (
    <>
      {mark === undefined ? null : (
        <div className="bg-secondary-container flex justify-center py-8">{mark}</div>
      )}
      <DialogHeader>
        <DialogTitle className="text-headline-small text-balance">{title}</DialogTitle>
        {description === undefined ? null : (
          <DialogDescription className="text-body-large">{description}</DialogDescription>
        )}
      </DialogHeader>
      {children === undefined ? null : (
        <DialogBody className="flex flex-col gap-4">{children}</DialogBody>
      )}
      {actions === undefined ? null : <DialogFooter>{actions}</DialogFooter>}
    </>
  );
}

/** Props for the parts of the dialog that describe one invitation. */
interface InvitationDetailProps {
  readonly preview: InvitationPreviewOut;
}

/** Who is already in the workspace, and what joining makes this person there. */
function InvitationPeople({ preview }: InvitationDetailProps): JSX.Element {
  return (
    <Surface tone="page" pad="comfortable" className="flex flex-col gap-3">
      {/* One person is the inviter, whom the title already names. */}
      {preview.peopleCount > 1 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex shrink-0 -space-x-1" aria-hidden="true">
            {preview.people.map((person, index) => (
              <ActorAvatar
                key={index}
                kind="human"
                name={person.displayName}
                avatarUrl={person.avatar}
                size={32}
                className="ring-surface ring-2"
              />
            ))}
          </span>
          <span className="text-on-surface text-body-medium">{peopleSummary(preview)}</span>
        </div>
      ) : null}
      <p className="text-on-surface-variant text-body-medium">{invitationAccess(preview)}</p>
    </Surface>
  );
}

/** Props for {@link SwitchAccountButton}. */
interface SwitchAccountButtonProps {
  readonly userId: string;
  /** This invitation's own path, where signing in as someone else returns to. */
  readonly invitationPath: string;
}

/** Sign out, then come back to this invitation as another account. */
function SwitchAccountButton({ userId, invitationPath }: SwitchAccountButtonProps): JSX.Element {
  const queryClient = useQueryClient();
  const { reportSessionCleanupFailure, reportSignOutFailure } = useAuthenticationInterlock();
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="text-primary -ml-3 shrink-0 self-start sm:-mr-2 sm:ml-0 sm:self-center"
      onClick={() => {
        void signOutAndPurge(queryClient, userId, signInReturnPath(invitationPath)).catch(
          (error: unknown) => {
            if (error instanceof SignOutCleanupError) reportSessionCleanupFailure();
            else reportSignOutFailure();
          },
        );
      }}
    >
      Switch account
    </Button>
  );
}

/** The signed-in account, as {@link PendingInvitation} compares it with the invited address. */
interface SignedInUser extends LabelledSessionUser {
  readonly id: string;
}

/** Whether the invitation was addressed to someone other than the signed-in account. */
function isAddressedElsewhere(preview: InvitationPreviewOut, user: SignedInUser): boolean {
  return preview.email.trim().toLowerCase() !== user.email.trim().toLowerCase();
}

/** Props for {@link PendingInvitation}. */
interface PendingInvitationProps {
  readonly preview: InvitationPreviewOut;
  readonly user: SignedInUser | null;
  readonly invitationPath: string;
  readonly accepting: boolean;
  readonly onAccept: () => void;
  readonly onDecline: () => void;
}

/** Props for {@link DifferentAccount}. */
interface DifferentAccountProps extends InvitationDetailProps {
  readonly user: SignedInUser;
  readonly invitationPath: string;
}

/** Which account would join, when the invitation was sent to another address. */
function DifferentAccount({ preview, user, invitationPath }: DifferentAccountProps): JSX.Element {
  return (
    <Surface
      tone="page"
      pad="comfortable"
      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="text-body-medium min-w-0 break-words">
        <p className="text-on-surface">
          You’re signed in as <strong>{accountLabel({ user }) ?? user.name}</strong>
        </p>
        <p className="text-on-surface-variant">This was sent to {preview.email}</p>
      </div>
      <SwitchAccountButton userId={user.id} invitationPath={invitationPath} />
    </Surface>
  );
}

/** An invitation that can be accepted: who asked, what the workspace is, and who is in it. */
function PendingInvitation({
  preview,
  user,
  invitationPath,
  accepting,
  onAccept,
  onDecline,
}: PendingInvitationProps): JSX.Element {
  return (
    <InvitationView
      mark={<InvitationMark invitation={preview} />}
      title={invitationHeadline(preview)}
      {...(preview.organizationPurpose ? { description: preview.organizationPurpose } : {})}
      actions={
        <>
          <Button type="button" variant="ghost" disabled={accepting} onClick={onDecline}>
            Not now
          </Button>
          <Button type="button" disabled={accepting} onClick={onAccept}>
            {accepting ? 'Joining…' : 'Join workspace'}
          </Button>
        </>
      }
    >
      <InvitationPeople preview={preview} />
      {user !== null && isAddressedElsewhere(preview, user) ? (
        <DifferentAccount preview={preview} user={user} invitationPath={invitationPath} />
      ) : null}
    </InvitationView>
  );
}

/** Where someone goes when they do not join, and what the button that takes them there says. */
interface WayOut {
  readonly label: string;
  readonly href: string;
}

/** Someone with no workspace needs setup; Today would be an empty page with no way forward. */
function wayOut(hasWorkspace: boolean): WayOut {
  return hasWorkspace
    ? { label: 'Go to Today', href: '/today' }
    : { label: 'Create a workspace', href: onboardingPath(null) };
}

/** Whether a read failed because nothing exists at that address. */
function isMissing(error: unknown): boolean {
  return error instanceof UserFacingError && error.status === 404;
}

/** The invitation, the workspaces this person already belongs to, and the accept action. */
function useInvitation(token: string) {
  const router = useAppRouter();
  const queryClient = useQueryClient();
  const previewQ = useApiQuery(
    apiQueryOptions<InvitationPreviewOut>(
      queryKeys.invitationPreview(token),
      () => api.v1.invitations[':token'].$get({ param: { token } }),
      'Could not load this workspace invitation.',
      { enabled: token.length > 0, staleTime: STALE.volatile },
    ),
  );
  const orgsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgs(),
      () => fetchAllOrganizations(api),
      'Could not load your organizations.',
      { staleTime: STALE.static },
    ),
  );
  const acceptM = useApiMutation<MemberOut, undefined>({
    mutationFn: () =>
      unwrap(
        () => api.v1.invitations[':token'].acceptance.$post({ param: { token } }),
        'Could not accept this invitation.',
      ),
    invalidateKeys: [queryKeys.orgs(), queryKeys.invitationPreview(token)],
    failureTitle: 'Could not accept this invitation.',
    // A refusal usually means the invitation changed after this page read it, so read it again.
    onError: () => void previewQ.refetch(),
    onSuccess: async (member) => {
      // The workspace page resolves itself against this list, so it has to include the new one.
      await queryClient.invalidateQueries({ queryKey: queryKeys.orgs() });
      router.push(`/orgs/${member.organizationId}/my-work`);
    },
  });
  return { router, previewQ, orgsQ, acceptM };
}

/** Props for {@link InvitationNotice}. */
interface InvitationNoticeProps {
  readonly mark?: ReactNode;
  readonly title: string;
  readonly body?: string;
  readonly action: string;
  readonly onAction: () => void;
}

/** An invitation with nothing to accept: what happened, and the one way on. */
function InvitationNotice({
  mark,
  title,
  body,
  action,
  onAction,
}: InvitationNoticeProps): JSX.Element {
  return (
    <InvitationView
      mark={mark}
      title={title}
      {...(body === undefined ? {} : { description: body })}
      actions={
        <Button type="button" onClick={onAction}>
          {action}
        </Button>
      }
    />
  );
}

/** Props for {@link LoadedInvitation}. */
interface LoadedInvitationProps {
  readonly hasWorkspace: boolean;
  readonly preview: InvitationPreviewOut;
  /** Whether this person already belongs to the workspace. */
  readonly member: boolean;
  readonly joining: boolean;
  readonly invitationPath: string;
  readonly onAccept: () => void;
  readonly onNavigate: (href: string) => void;
}

/** The invitation once read: already a member, no longer usable, or ready to accept. */
function LoadedInvitation({
  hasWorkspace,
  preview,
  member,
  joining,
  invitationPath,
  onAccept,
  onNavigate,
}: LoadedInvitationProps): JSX.Element {
  const { data: session } = useSession();
  const exit = wayOut(hasWorkspace);
  const mark = <InvitationMark invitation={preview} />;
  const closed = closedInvitationHeadline(preview);
  const leave = (): void => {
    onNavigate(exit.href);
  };
  // Joining refreshes both reads before the workspace opens. Hold the card until it does.
  if (!joining && member) {
    return (
      <InvitationNotice
        mark={mark}
        title={`You’re already in ${preview.organizationName}`}
        action="Open workspace"
        onAction={() => {
          onNavigate(`/orgs/${preview.organizationId}/my-work`);
        }}
      />
    );
  }
  if (!joining && closed !== null) {
    return (
      <InvitationNotice
        mark={mark}
        title={closed}
        body={askForNewInvitation(preview)}
        action={exit.label}
        onAction={leave}
      />
    );
  }
  return (
    <PendingInvitation
      preview={preview}
      user={session?.user ?? null}
      invitationPath={invitationPath}
      accepting={joining}
      onAccept={onAccept}
      onDecline={leave}
    />
  );
}

/** Props for {@link InvitationContent}. */
interface InvitationContentProps {
  readonly token: string;
  readonly invitationPath: string;
  readonly invitation: ReturnType<typeof useInvitation>;
  readonly hasWorkspace: boolean;
}

/** What the dialog says at each stage of reading the invitation. */
function InvitationContent({
  token,
  invitationPath,
  invitation: { router, previewQ, orgsQ, acceptM },
  hasWorkspace,
}: InvitationContentProps): JSX.Element {
  const exit = wayOut(hasWorkspace);
  const navigate = (href: string): void => {
    router.push(href);
  };
  if (token.length === 0 || isMissing(previewQ.error)) {
    return (
      <InvitationNotice
        title="Invitation not found"
        body="Check that you opened the whole link."
        action={exit.label}
        onAction={() => {
          navigate(exit.href);
        }}
      />
    );
  }
  if (previewQ.isError) {
    return (
      <InvitationView title={<span className="sr-only">Workspace invitation</span>}>
        <QueryLoadFailure title="Workspace invitation" query={previewQ} size="panel" />
      </InvitationView>
    );
  }
  if (previewQ.isPending || orgsQ.isPending) {
    // placeholder: the two avatars, who invited you to what, then the people there.
    return (
      <InvitationView
        mark={<div className="h-16" />}
        title={
          <>
            <span className="sr-only">Workspace invitation</span>
            <Skeleton className="h-16 w-full rounded-lg" />
          </>
        }
      >
        <Skeleton className="h-16 w-full rounded-lg" />
      </InvitationView>
    );
  }
  const preview = previewQ.data;
  return (
    <LoadedInvitation
      hasWorkspace={hasWorkspace}
      preview={preview}
      member={orgsQ.data?.items.some((org) => org.id === preview.organizationId) ?? false}
      joining={acceptM.isPending || acceptM.isSuccess}
      invitationPath={invitationPath}
      onAccept={() => {
        acceptM.mutate(undefined);
      }}
      onNavigate={navigate}
    />
  );
}

/**
 * Prop-free client entry for `/invitations/[token]`.
 *
 * @remarks
 * The token authorizes whoever holds it, so a person signed in with another email may accept. The
 * dialog names both addresses in that case, and offers to switch account.
 *
 * @returns The invitation, or what to do when the link can no longer be used.
 */
export default function InvitationAcceptClient(): JSX.Element {
  const { params, pathname } = useAppLocation();
  const rawToken = params['token'];
  const token = typeof rawToken === 'string' ? decodeURIComponent(rawToken) : '';
  const invitation = useInvitation(token);
  const joining = invitation.acceptM.isPending || invitation.acceptM.isSuccess;
  const hasWorkspace = invitation.orgsQ.data?.items.length !== 0;

  return (
    <InvitationDialog
      // Leaving without a workspace means creating one, which a stray Escape must not decide.
      onDismiss={
        hasWorkspace && !joining
          ? () => {
              invitation.router.push(wayOut(true).href);
            }
          : null
      }
    >
      <InvitationContent
        token={token}
        invitationPath={pathname}
        invitation={invitation}
        hasWorkspace={hasWorkspace}
      />
    </InvitationDialog>
  );
}
