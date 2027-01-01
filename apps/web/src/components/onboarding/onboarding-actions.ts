/**
 * API mutations invoked by the onboarding wizard, kept separate from page layout state so
 * every handler stays small, typed, and easy to reason about.
 */
import type { AthenaApprovalMode } from '@docket/planning/hub-preferences-contract';

import { api } from '@/lib/api';
import { invitationToken } from '@/lib/auth-navigation';

import { localDateIso } from './schedule-model';

/** Activate the 14-day cardless Docket Pro trial on a newly created organization. */
export async function activateProTrial(orgId: string): Promise<void> {
  const res = await api.v1.orgs[':orgId'].billing.trial.$post({ param: { orgId } });
  // 409 means a trial was already started for this workspace; keep onboarding idempotent.
  if (!res.ok && res.status !== 409) {
    throw new Error('Could not start your 14-day Docket Pro trial. Try again.');
  }
}

/** Look up the org's standard Member role and send queued teammate invitations. */
export async function dispatchInvitations(orgId: string, emails: readonly string[]): Promise<void> {
  if (emails.length === 0) return;
  const rolesRes = await api.v1.orgs[':orgId'].roles.$get({ param: { orgId }, query: {} });
  if (!rolesRes.ok) {
    throw new Error('Could not load workspace roles for your invitations.');
  }
  const { items } = (await rolesRes.json()) as {
    items: readonly { readonly id: string; readonly key: string }[];
  };
  const targetRole = items.find((r) => r.key === 'member') ?? items[0];
  if (!targetRole) {
    throw new Error('Could not find a member role for your invitations.');
  }

  for (const email of emails) {
    const res = await api.v1.orgs[':orgId'].members.invitations.$post({
      param: { orgId },
      json: { email, roleId: targetRole.id },
    });
    if (!res.ok && res.status !== 409) {
      throw new Error(`Could not send invitation to ${email}.`);
    }
  }
}

/**
 * Join the workspace someone signed up from an invitation to join.
 *
 * @remarks
 * Signing up from the link is the acceptance, so there is nothing left to confirm.
 *
 * @param invitationPath - The `/invitations/<token>` path they arrived with.
 * @returns The workspace's page, or the invitation itself when it could not be accepted, because
 *   that page says why.
 */
export async function joinInvitedWorkspace(invitationPath: string): Promise<string> {
  const token = invitationToken(invitationPath);
  if (token === null) return invitationPath;
  try {
    const res = await api.v1.invitations[':token'].acceptance.$post({
      param: { token },
    });
    if (!res.ok) return invitationPath;
    const { organizationId } = await res.json();
    return `/orgs/${organizationId}/my-work`;
  } catch {
    return invitationPath;
  }
}

/** Persist the user's selected Athena approval mode onto Hub preferences. */
export async function persistAthenaMode(approvalMode: AthenaApprovalMode): Promise<void> {
  const res = await api.v1.hub.preferences.$patch({ json: { athena: { approvalMode } } });
  if (!res.ok) {
    throw new Error('Could not save your Athena preference. Try again.');
  }
}

/** Capture starter tasks into the workspace and schedule each onto Today's plan. */
export async function persistFirstPlanTasks(
  orgId: string,
  titles: readonly string[],
  timezone: string,
): Promise<void> {
  if (titles.length === 0) return;
  const today = localDateIso(timezone);
  for (let index = 0; index < titles.length; index++) {
    const text = titles[index]?.trim();
    if (!text) continue;
    const captureRes = await api.v1.orgs[':orgId'].capture.$post({
      param: { orgId },
      json: { text },
    });
    if (!captureRes.ok) {
      throw new Error('Could not add your starter tasks. Try again.');
    }
    const created = (await captureRes.json()) as { id: string };
    const planRes = await api.v1['daily-plan'].$post({
      json: {
        refOrganizationId: orgId,
        refTaskId: created.id,
        date: today,
        sort: index,
      },
    });
    if (!planRes.ok) {
      throw new Error('Added your task, but could not place the task on today’s plan.');
    }
  }
}
