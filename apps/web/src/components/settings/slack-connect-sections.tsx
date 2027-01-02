'use client';

/**
 * Connected wrappers that wire Slack settings panels to their OAuth initiation endpoints.
 */
import type { JSX } from 'react';

import { FailureNotice } from '@/components/feedback';
import { failureSentence } from '@/lib/failure-presentation';
import { useAppSearchParams } from '@/lib/app-location';
import { useApiMutation } from '@/lib/query';

import { CardNote } from './card-note';
import { SlackOrgSettingsSection } from './slack-org-settings-section';
import { SlackPersonalSettingsSection } from './slack-personal-settings-section';
import { fetchSlackOrgInstallUrl, fetchSlackPersonalConnectUrl } from './slack-settings-client';

/** Props for {@link ConnectedSlackOrgSection}. */
export interface ConnectedSlackOrgSectionProps {
  /** Active organization id. */
  readonly orgId: string;
  /** Whether the viewer holds `manage` capability in the organization. */
  readonly canManage: boolean;
}

/** Props for {@link ConnectedSlackPersonalSection}. */
export interface ConnectedSlackPersonalSectionProps {
  /** Optional workspace id hint for personal Slack link creation. */
  readonly orgId?: string | undefined;
}

/** Workspace Slack bot settings and channel bindings wired to `/install-url`. */
export function ConnectedSlackOrgSection({
  orgId,
  canManage,
}: ConnectedSlackOrgSectionProps): JSX.Element {
  const searchParams = useAppSearchParams();
  const returnStatus = searchParams.get('slack');
  const install = useApiMutation({
    // `ConnectFailure` says what failed.
    failure: 'silent',
    mutationFn: () => fetchSlackOrgInstallUrl(orgId),
    onSuccess: (result) => {
      window.location.assign(result.url);
    },
  });

  return (
    <div className="flex flex-col gap-2">
      <SlackOrgSettingsSection
        orgId={orgId}
        canManage={canManage}
        onConnect={() => {
          install.mutate(undefined);
        }}
      />
      <SlackReturnBanner
        returnStatus={returnStatus}
        error={install.isError ? install.error : null}
        fallbackMessage="Could not start the Slack workspace connection."
        connectedMessage="Slack workspace connected."
        errorMessage="Slack authorization could not be completed. Try connecting again."
      />
    </div>
  );
}

/** Personal Slack presence settings wired to `/me/slack/connect`. */
export function ConnectedSlackPersonalSection({
  orgId,
}: ConnectedSlackPersonalSectionProps): JSX.Element {
  const searchParams = useAppSearchParams();
  const returnStatus = searchParams.get('slack');
  const connect = useApiMutation({
    // `ConnectFailure` says what failed.
    failure: 'silent',
    mutationFn: () => fetchSlackPersonalConnectUrl(orgId),
    onSuccess: (result) => {
      window.location.assign(result.url);
    },
  });

  return (
    <div className="flex flex-col gap-2">
      <SlackPersonalSettingsSection
        onLinkAccount={() => {
          connect.mutate(undefined);
        }}
      />
      <SlackReturnBanner
        returnStatus={returnStatus}
        error={connect.isError ? connect.error : null}
        fallbackMessage="Could not start your personal Slack connection."
        connectedMessage="Personal Slack account linked."
        errorMessage="Slack account linking could not be completed. Try again."
      />
    </div>
  );
}

interface SlackReturnBannerProps {
  readonly returnStatus: string | null;
  readonly error: unknown;
  readonly fallbackMessage: string;
  readonly connectedMessage: string;
  readonly errorMessage: string;
}

function SlackReturnBanner({
  returnStatus,
  error,
  fallbackMessage,
  connectedMessage,
  errorMessage,
}: SlackReturnBannerProps): JSX.Element | null {
  if (error) {
    return <FailureNotice title={failureSentence(error, fallbackMessage)} />;
  }
  if (returnStatus === 'connected') {
    return <CardNote tone="muted">{connectedMessage}</CardNote>;
  }
  if (returnStatus === 'error') {
    return <FailureNotice title={errorMessage} />;
  }
  return null;
}
