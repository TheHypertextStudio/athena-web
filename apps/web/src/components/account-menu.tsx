'use client';

import { realEmail } from '@docket/identity-access/account-contract';
import { useQueryClient } from '@tanstack/react-query';

import { useShellDrawer, useShellSidebar } from '@docket/ui/components';
import { ChevronsUpDown, LogOut, Plus, Settings } from '@docket/ui/icons';
import {
  Avatar,
  AvatarFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@docket/ui/primitives';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import type { JSX } from 'react';

import { PersonHandle } from '@/components/people/person-handle';
import { ownUsername, useOwnProfile } from '@/lib/own-profile';
import { SignOutCleanupError, signOutAndPurge } from '@/lib/sign-out';
import { useAuthenticationInterlock } from '@/components/authentication-interlock';
import {
  DEFAULT_PERSONAL_SETTINGS_SECTION,
  personalSectionHref,
} from '@/components/settings/settings-registry';

/** The display identity already resolved by the authenticated shell. */
export interface AccountMenuIdentity {
  /** Better Auth account id captured by destructive session controls. */
  readonly userId: string;
  /** The account's display name, which may be empty for legacy accounts. */
  readonly name: string;
  /** The account email, or empty for an account without one. */
  readonly email: string;
}

/**
 * The account control pinned to the foot of the app sidebar.
 *
 * @remarks
 * Gives sign-out a visible, discoverable home instead of hiding it in the command palette only
 * (audit finding). Shows the signed-in identity (name, then username or email) and opens a menu with global
 * workspace creation plus sign-out. The parent shell supplies the identity it already resolved
 * from the server session, live session, or permitted offline snapshot. Avoiding a second session
 * read here keeps the server tree and first client tree identical during hydration.
 * One default export per the component-file convention.
 */
export default function AccountMenu({
  onCreateWorkspace,
  identity,
}: {
  /** Open the shared-workspace creation flow. */
  onCreateWorkspace: () => void;
  /** Server/live/offline display identity resolved once by the shell. */
  identity: AccountMenuIdentity;
}): JSX.Element {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { reportSessionCleanupFailure, reportSignOutFailure } = useAuthenticationInterlock();
  // When this menu is rendered inside the mobile off-canvas nav drawer, a selection must both act
  // and close the drawer — otherwise the destination renders behind the still-open drawer. `null`
  // on the static desktop rail (no drawer to close), so every call is a safe no-op there.
  const dismissDrawer = useShellDrawer();
  // Inside the drawer the sidebar is always expanded, so this row is too.
  const { collapsed: sidebarCollapsed } = useShellSidebar();
  const collapsed = sidebarCollapsed && dismissDrawer === null;
  const { name } = identity;
  // An account created without an email carries a placeholder address that is never shown.
  const email = realEmail(identity.email) ?? '';
  const label = name.trim() || email;
  const initial = (label || '?').charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className={
            // The avatar is the identity; the name and address are what the menu itself opens with,
            // so a collapsed sidebar loses nothing but the duplication.
            collapsed
              ? 'text-on-surface hover:bg-surface-container-high focus-visible:ring-ring mx-auto flex size-10 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none'
              : 'bg-surface-container-low text-on-surface hover:bg-surface-container-high focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none'
          }
        >
          <Avatar className="size-7 shrink-0">
            <AvatarFallback className="text-label-medium">{initial}</AvatarFallback>
          </Avatar>
          {collapsed ? null : <AccountMenuTriggerLabel label={label} name={name} email={email} />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" width="md">
        <SignedInAs name={name} email={email} />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            dismissDrawer?.();
            onCreateWorkspace();
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          Create workspace
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            dismissDrawer?.();
            router.push(personalSectionHref(DEFAULT_PERSONAL_SETTINGS_SECTION));
          }}
        >
          <Settings aria-hidden="true" className="size-4" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            dismissDrawer?.();
            // Centralized: sign-out must also clear the in-memory cache, the offline identity
            // snapshot, and every persisted cache bucket before navigating.
            void signOutAndPurge(queryClient, identity.userId).catch((error: unknown) => {
              if (error instanceof SignOutCleanupError) {
                reportSessionCleanupFailure();
                return;
              }
              reportSignOutFailure();
            });
          }}
        >
          <LogOut aria-hidden="true" className="size-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Props for {@link SignedInAs}. */
interface SignedInAsProps {
  readonly name: string;
  readonly email: string;
}

/** The menu's first line: the email, else the username, else the name. */
function SignedInAs({ name, email }: SignedInAsProps): JSX.Element {
  const username = ownUsername(useOwnProfile().profile);
  const who = email || (username ? `@${username}` : name);
  return (
    <DropdownMenuLabel className="text-body-medium truncate">
      Signed in as <span className="font-emphasis">{who}</span>
    </DropdownMenuLabel>
  );
}

/** Props for {@link AccountMenuTriggerLabel}. */
interface AccountMenuTriggerLabelProps {
  /** The name, or the email when there is no name. */
  readonly label: string;
  /** The account's display name, possibly empty. */
  readonly name: string;
  /** The sign-in email. */
  readonly email: string;
}

/**
 * The expanded trigger's text: the name, then the username when there is one, else the email.
 *
 * @remarks
 * The username comes from the person's profile read, after the shell's session identity. The
 * server render and the first client render both start without it, so hydration stays identical.
 */
function AccountMenuTriggerLabel({
  label,
  name,
  email,
}: AccountMenuTriggerLabelProps): JSX.Element {
  const handle = ownUsername(useOwnProfile().profile);
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="text-body-medium-emphasized block truncate">{label}</span>
        {handle ? (
          <PersonHandle handle={handle} className="text-label-medium" />
        ) : name && email ? (
          <span className="text-on-surface-variant text-label-medium block truncate">{email}</span>
        ) : null}
      </span>
      <ChevronsUpDown aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />
    </>
  );
}
