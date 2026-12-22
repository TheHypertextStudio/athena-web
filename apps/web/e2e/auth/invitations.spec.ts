/**
 * Invitation e2e: every kind of invitee opens the link and ends up inside the workspace.
 *
 * Drives the running dev stack from the emailed link to the workspace page, for someone brand new,
 * someone with an account who is signed out, and someone signed in with a different email. It also
 * covers the links that can no longer admit anyone.
 */
import type { Browser, Page, TestInfo } from '@playwright/test';

import { newUser, signOut, signUpAndOnboard, type TestUser } from '../helpers/app';
import { TIMEOUTS, myWorkHref } from '../helpers/constants';
import { expect, test } from '../helpers/fixtures';
import { apiJson } from '../helpers/net';
import { requestSignupCodeWithRateLimit } from '../helpers/signup-code';
import { attachShot } from '../helpers/ui';
import { addVirtualAuthenticator } from '../helpers/webauthn';
import { assertDefined } from '@docket/test-utils';

/** A shared workspace and the way to invite people into it. */
interface Inviter {
  readonly orgId: string;
  readonly orgName: string;
  readonly invite: (email: string) => Promise<Invitation>;
  readonly revoke: (invitation: Invitation) => Promise<void>;
}

/** One sent invitation: its id for revoking, and the path its emailed link opens. */
interface Invitation {
  readonly id: string;
  readonly path: string;
}

/** Sign up an owner with a shared workspace, on a device of their own. */
async function createInviter(browser: Browser): Promise<Inviter> {
  const page = await (await browser.newContext()).newPage();
  await addVirtualAuthenticator(page);
  await signUpAndOnboard(page, 'Inviter');
  // Unique per run: the dev database keeps every earlier run's workspaces.
  const orgName = `Northline ${String(Date.now())}`;
  const { organization } = await apiJson<{ organization: { id: string } }>(page, '/v1/orgs', {
    method: 'POST',
    body: { isPersonal: false, name: orgName, intent: 'startup', vocabulary: 'startup' },
  });
  const orgId = organization.id;
  // Inviting people is a paid capability, so the workspace starts its trial as onboarding does.
  await apiJson(page, `/v1/orgs/${orgId}/billing/trial`, { method: 'POST' });
  const roles = await apiJson<{ items: { id: string; key: string }[] }>(
    page,
    `/v1/orgs/${orgId}/roles`,
  );
  const roleId = assertDefined(roles.items.find((role) => role.key === 'member')).id;
  return {
    orgId,
    orgName,
    invite: async (email) => {
      const created = await apiJson<{ id: string; inviteUrl: string }>(
        page,
        `/v1/orgs/${orgId}/members/invitations`,
        { method: 'POST', body: { email, roleId } },
      );
      return { id: created.id, path: new URL(created.inviteUrl).pathname };
    },
    revoke: async ({ id }) => {
      await apiJson(page, `/v1/orgs/${orgId}/members/invitations/${id}`, { method: 'DELETE' });
    },
  };
}

/** Create an account from whatever sign-up page is open, without navigating by hand. */
async function completeSignUp(page: Page, { name, email }: TestUser): Promise<void> {
  const submit = page.getByRole('button', { name: 'Continue with email' });
  await expect(async () => {
    await page.fill('#name', name);
    await page.fill('#email', email);
    await expect(submit).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: TIMEOUTS.pageReady });
  const code = await requestSignupCodeWithRateLimit(
    async () => {
      const response = page.waitForResponse((r) => r.url().includes('/sign-up/request-code'));
      await submit.click();
      return response;
    },
    (milliseconds) => page.waitForTimeout(milliseconds),
  );
  await page.fill('#code', assertDefined(code));
  await page.getByRole('button', { name: 'Verify code' }).click();
  await page.getByRole('button', { name: 'Create passkey' }).click();
}

/** The invitation dialog or auth screen, by who sent it and where it leads. */
function invitedTo(inviter: Inviter): RegExp {
  return new RegExp(`^Inviter E2E invited you to ${inviter.orgName}$`);
}

/** Confirm the workspace itself is on screen. */
async function expectInside(page: Page, inviter: Inviter, testInfo: TestInfo): Promise<void> {
  await page.waitForURL(`**${myWorkHref(inviter.orgId)}`, { timeout: TIMEOUTS.pageReady });
  // The URL alone does not prove it: the invitation page used to stay on screen under it.
  await expect(page.getByRole('heading', { name: 'My Work' })).toBeVisible({
    timeout: TIMEOUTS.pageReady,
  });
  await attachShot(testInfo, page, 'workspace.png');
}

/** Accept the open invitation and confirm the workspace opens. */
async function acceptAndEnter(page: Page, inviter: Inviter, testInfo: TestInfo): Promise<void> {
  await expect(page.getByRole('dialog', { name: invitedTo(inviter) })).toBeVisible({
    timeout: TIMEOUTS.pageReady,
  });
  await attachShot(testInfo, page, 'invitation.png');
  await page.getByRole('button', { name: 'Join workspace' }).click();
  await expectInside(page, inviter, testInfo);
}

test.describe('workspace invitations', () => {
  test.describe.configure({ timeout: 240_000 });

  test('someone brand new signs up and lands in the workspace', async ({
    page,
    browser,
  }, testInfo) => {
    const inviter = await createInviter(browser);
    const invitee = newUser('Invitee');
    const { path } = await inviter.invite(invitee.email);

    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in\?callbackURL=%2Finvitations%2F/);
    // Someone new learns who invited them, and to what, before being asked for anything.
    await expect(page.getByRole('heading', { name: invitedTo(inviter) })).toBeVisible({
      timeout: TIMEOUTS.pageReady,
    });
    await attachShot(testInfo, page, 'sign-in.png');
    await page.getByRole('link', { name: 'Create an account' }).click();
    await page.waitForURL(/\/sign-up\?callbackURL=/, { timeout: TIMEOUTS.pageReady });
    await expect(page.getByRole('heading', { name: `Join ${inviter.orgName}` })).toBeVisible();
    await completeSignUp(page, invitee);

    // Backup codes are the only setup screen: no plan, workspace name, or team questions.
    await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible({
      timeout: TIMEOUTS.pageReady,
    });
    await attachShot(testInfo, page, 'recovery-codes.png');
    await page.getByRole('button', { name: 'Skip for now' }).click();
    // Signing up from the link is the acceptance, so nothing asks again.
    await expectInside(page, inviter, testInfo);
  });

  test('someone with an account signs in and lands in the workspace', async ({
    page,
    browser,
  }, testInfo) => {
    // This spec covers the explicit button ceremony. Without this override, Chromium's conditional
    // UI can auto-select the virtual credential and navigate before Playwright reaches the button.
    await page.addInitScript(() => {
      if (!('PublicKeyCredential' in window)) return;
      Object.defineProperty(window.PublicKeyCredential, 'isConditionalMediationAvailable', {
        configurable: true,
        value: async () => false,
      });
    });

    const { user } = await signUpAndOnboard(page, 'Member');
    await signOut(page);
    const inviter = await createInviter(browser);
    const { path } = await inviter.invite(user.email);

    await page.goto(path);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.waitForURL(`**${path}`, { timeout: TIMEOUTS.pageReady });
    await acceptAndEnter(page, inviter, testInfo);
  });

  test('a signed-in person sees when the invitation went to another email', async ({
    page,
    browser,
  }, testInfo) => {
    const inviter = await createInviter(browser);
    const { path } = await inviter.invite('someone.else@example.com');
    const { user } = await signUpAndOnboard(page, 'Other');

    await page.goto(path);
    const invitation = page.getByRole('dialog', { name: invitedTo(inviter) });
    await expect(invitation.getByText(user.email)).toBeVisible({ timeout: TIMEOUTS.pageReady });
    await expect(invitation.getByText('This was sent to someone.else@example.com')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Switch account' })).toBeVisible();
    await acceptAndEnter(page, inviter, testInfo);

    // The same link now opens the workspace for the person who used it.
    await page.goto(path);
    await page.getByRole('button', { name: 'Open workspace' }).click();
    await page.waitForURL(`**${myWorkHref(inviter.orgId)}`);
  });

  test('a link that can no longer be used says so', async ({ page, browser }, testInfo) => {
    const inviter = await createInviter(browser);
    const revoked = await inviter.invite('revoked@example.com');
    await inviter.revoke(revoked);
    await signUpAndOnboard(page, 'Late');

    await page.goto(revoked.path);
    await expect(page.getByText(/^Your invitation to .+ was canceled$/)).toBeVisible({
      timeout: TIMEOUTS.pageReady,
    });
    await attachShot(testInfo, page, 'revoked.png');
    await page.goto('/invitations/not-a-real-token');
    await expect(page.getByText('Invitation not found')).toBeVisible();
  });

  test('an invitation link never forwards to another site', async ({ page }) => {
    await signUpAndOnboard(page, 'Redirect');
    for (const target of ['https://evil.example/invitations/x', '//evil.example/invitations/x']) {
      await page.goto(`/sign-in?callbackURL=${encodeURIComponent(target)}`);
      await page.waitForURL('**/today');
      expect(new URL(page.url()).hostname).not.toContain('evil');
    }
  });
});
