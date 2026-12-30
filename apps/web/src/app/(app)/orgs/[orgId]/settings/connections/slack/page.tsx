'use client';

import type { JSX } from 'react';

import {
  ConnectedSlackOrgSection,
  ConnectedSlackPersonalSection,
} from '@/components/settings/slack-connect-sections';
import { SettingsSectionPage } from '@/components/settings/settings-section-page';
import { useCanManageOrg } from '@/components/settings/use-can-manage-org';
import { useConnectionsParent } from '@/components/settings/use-connections-parent';
import { useTypedRoute } from '@/lib/app-location';

/** Configure workspace Slack bot settings, channel bindings, and personal Focus sync. */
export default function OrgSlackSettingsPage(): JSX.Element {
  const {
    params: { orgId },
  } = useTypedRoute('/orgs/[orgId]/settings/connections/slack');
  const { canManage } = useCanManageOrg(orgId);
  const parent = useConnectionsParent(orgId);

  return (
    <SettingsSectionPage
      title="Slack"
      description="Connect Slack for Anchor Cards, link previews, Quick Capture, and Focus status."
      parent={parent}
    >
      <ConnectedSlackOrgSection orgId={orgId} canManage={canManage} />
      <ConnectedSlackPersonalSection orgId={orgId} />
    </SettingsSectionPage>
  );
}
