'use client';

import type { InvitationPreviewOut, MemberOut } from '@docket/identity-access/member-contract';
import { EmptyState, InlineBanner } from '@docket/ui/components';
import { Badge, Button, Skeleton, Surface } from '@docket/ui/primitives';
import { Building, CheckCircle2, Mail } from '@docket/ui/icons';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { useAppLocation } from '@/lib/app-location';
import { useAppRouter } from '@/lib/interactions/navigation';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

const STATUS_COPY: Readonly<
  Record<Exclude<InvitationPreviewOut['status'], 'pending'>, { title: string; body: string }>
> = {
  accepted: {
    title: 'Invitation already accepted',
    body: 'This invitation link has already been redeemed. Open your workspace switcher to visit the workspace.',
  },
  expired: {
    title: 'Invitation expired',
    body: 'This invitation link is past its expiration date. Ask a workspace administrator to send a new invitation.',
  },
  revoked: {
    title: 'Invitation revoked',
    body: 'A workspace administrator revoked this invitation before it was accepted.',
  },
};

function InvitationActions({
  preview,
  acceptedOrgId,
  accepting,
  onAccept,
  onNavigate,
}: {
  readonly preview: InvitationPreviewOut;
  readonly acceptedOrgId: string | null;
  readonly accepting: boolean;
  readonly onAccept: () => void;
  readonly onNavigate: (href: string) => void;
}): JSX.Element {
  if (acceptedOrgId) {
    return (
      <InlineBanner
        tone="info"
        title={`Joined ${preview.organizationName}`}
        icon={<CheckCircle2 aria-hidden="true" className="size-4" />}
        action={{
          label: 'Open workspace',
          onSelect: () => {
            onNavigate(`/orgs/${acceptedOrgId}/my-work`);
          },
        }}
      >
        Your membership is active.
      </InlineBanner>
    );
  }
  if (preview.status !== 'pending') {
    const statusCopy = STATUS_COPY[preview.status];
    return (
      <InlineBanner
        tone={preview.status === 'accepted' ? 'info' : 'warning'}
        title={statusCopy.title}
        action={{
          label: 'Go to Today',
          onSelect: () => {
            onNavigate('/today');
          },
        }}
      >
        {statusCopy.body}
      </InlineBanner>
    );
  }
  const expiryLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
    new Date(preview.expiresAt),
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-on-surface-variant text-body-medium">
        This invitation expires on {expiryLabel}.
      </p>
      <div className="flex items-center gap-3">
        <Button type="button" disabled={accepting} onClick={onAccept}>
          {accepting ? 'Joining workspace...' : 'Accept invitation'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            onNavigate('/today');
          }}
        >
          Not now
        </Button>
      </div>
    </div>
  );
}

function InvitationPreviewCard({
  preview,
  acceptedOrgId,
  accepting,
  onAccept,
  onNavigate,
}: {
  readonly preview: InvitationPreviewOut;
  readonly acceptedOrgId: string | null;
  readonly accepting: boolean;
  readonly onAccept: () => void;
  readonly onNavigate: (href: string) => void;
}): JSX.Element {
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-6 py-12">
      <div className="flex flex-col gap-1">
        <h1 className="text-on-surface text-headline-small">Workspace invitation</h1>
        <p className="text-on-surface-variant text-body-medium">
          Review the workspace details below before joining.
        </p>
      </div>
      <Surface tone="floating" shape="medium" pad="comfortable" className="flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="bg-surface-container text-on-surface flex size-10 shrink-0 items-center justify-center rounded-lg">
              <Building aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-on-surface text-title-medium">{preview.organizationName}</h2>
              <p className="text-on-surface-variant text-body-medium mt-0.5">
                Invited email: {preview.email}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge variant="outline">{preview.roleName}</Badge>
            {preview.asGuest ? <Badge variant="secondary">Guest</Badge> : null}
          </div>
        </div>
        <InvitationActions
          preview={preview}
          acceptedOrgId={acceptedOrgId}
          accepting={accepting}
          onAccept={onAccept}
          onNavigate={onNavigate}
        />
      </Surface>
    </div>
  );
}

/**
 * Prop-free client entry for `/invitations/[token]`.
 *
 * @returns The invitation preview and acceptance flow.
 */
export default function InvitationAcceptClient(): JSX.Element {
  const { params } = useAppLocation();
  const router = useAppRouter();
  const queryClient = useQueryClient();
  const rawToken = params['token'];
  const token = typeof rawToken === 'string' ? decodeURIComponent(rawToken) : '';
  const [acceptedOrgId, setAcceptedOrgId] = useState<string | null>(null);

  const previewQ = useApiQuery(
    apiQueryOptions<InvitationPreviewOut>(
      queryKeys.invitationPreview(token),
      () => api.v1.invitations[':token'].$get({ param: { token } }),
      'Could not load this workspace invitation.',
      { enabled: token.length > 0, staleTime: STALE.volatile },
    ),
  );

  const acceptMutation = useApiMutation<MemberOut, undefined>({
    mutationFn: () =>
      unwrap(
        () => api.v1.invitations[':token'].acceptance.$post({ param: { token } }),
        'Could not accept this invitation.',
      ),
    invalidateKeys: [queryKeys.orgs(), queryKeys.invitationPreview(token)],
    failureTitle: 'Could not accept this invitation.',
    onSuccess: async (member) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.orgs() });
      setAcceptedOrgId(member.organizationId);
      router.push(`/orgs/${member.organizationId}/my-work`);
    },
  });

  if (token.length === 0) {
    return (
      <div className="mx-auto max-w-lg py-12">
        <EmptyState
          icon={Mail}
          title="Missing invitation token"
          body="Open the full invitation link from your email to join the workspace."
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                router.push('/today');
              }}
            >
              Back to Today
            </Button>
          }
        />
      </div>
    );
  }

  if (previewQ.isPending) {
    // placeholder: the invitation's workspace name, target role, and expiry status while the preview loads.
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 py-12">
        <Skeleton className="h-10 w-64 rounded-lg" />
        <Skeleton className="h-44 w-full rounded-xl" />
      </div>
    );
  }

  if (previewQ.isError) {
    return (
      <div className="mx-auto max-w-lg py-12">
        <QueryLoadFailure title="Workspace invitation" query={previewQ} />
      </div>
    );
  }

  return (
    <InvitationPreviewCard
      preview={previewQ.data}
      acceptedOrgId={acceptedOrgId}
      accepting={acceptMutation.isPending}
      onAccept={() => {
        acceptMutation.mutate(undefined);
      }}
      onNavigate={(href) => {
        router.push(href);
      }}
    />
  );
}
