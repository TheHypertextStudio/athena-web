'use client';

import type { JSX } from 'react';

import {
  ConnectedSlackOrgSection,
  ConnectedSlackPersonalSection,
} from '@/components/settings/slack-connect-sections';
import { SettingsSectionPage } from '@/components/settings/settings-section-page';
import { useCanManageOrg } from '@/components/settings/use-can-manage-org';
import { usePersonalWorkspaceId } from '@/components/settings/use-personal-workspace-id';

/** Configure personal Slack status sync and personal-workspace Slack settings. */
export default function GlobalSlackSettingsPage(): JSX.Element {
  const orgId = usePersonalWorkspaceId();
  const { canManage } = useCanManageOrg(orgId ?? '');

  return (
    <SettingsSectionPage
      title="Slack"
      description="Save Slack messages as tasks, preview Docket links, and show Focus in your status."
      parent={{ label: 'Connections', href: '/settings/connections' }}
      loading={!orgId}
    >
      {orgId ? (
        <>
          <ConnectedSlackPersonalSection orgId={orgId} />
          <ConnectedSlackOrgSection orgId={orgId} canManage={canManage} />
        </>
      ) : null}
    </SettingsSectionPage>
  );
}
