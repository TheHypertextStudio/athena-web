'use client';

/**
 * `@docket/ui` — the integrated workspace switcher pinned at the top of the {@link Sidebar}.
 *
 * @remarks
 * Replaces the old left-edge org rail: a single styled dropdown that surfaces the *active
 * workspace* and lists every org the caller belongs to in one uniform list — personal and
 * shared orgs look and group identically, exactly like Linear. The trigger shows the active
 * workspace; opening it lists every workspace for one-click switching plus the host's shared
 * creation action.
 * Selecting a workspace rebinds the active org via {@link useContextState} (so the org accent
 * applies instantly) and reports the selection through {@link WorkspaceSwitcherProps.onSelect}
 * so the host can navigate.
 */
import * as React from 'react';

import { ChevronDown, Plus } from '../../icons';
import { getOrgAccent } from '../../lib/org-accent';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
} from '../../primitives';
import { useContextState } from './ContextProvider';
import { useShellDrawer } from './ShellDrawerContext';
import type { Workspace } from './workspaces';

/** Props for {@link WorkspaceSwitcher}. */
export interface WorkspaceSwitcherProps {
  /** Every org the caller belongs to, listed uniformly (no personal/shared partition). */
  readonly workspaces: readonly Workspace[];
  /**
   * Switch to a workspace by org id.
   *
   * @remarks
   * Fires in addition to the local context rebind, so the host can navigate imperatively.
   */
  readonly onSelect: (orgId: string) => void;
  /** Open the host application's shared-workspace creation flow. */
  readonly onCreate: () => void;
  /** Show a stable, disabled trigger while workspace context resolves. */
  readonly loading?: boolean;
  /**
   * Render the trigger as the workspace avatar alone.
   *
   * @remarks
   * The avatar is already the workspace's identity — it is accent-tinted and carries its initials —
   * so a collapsed sidebar loses the name but not the ability to tell which workspace it is in. The
   * name stays in the trigger's accessible name and in the menu the trigger opens.
   */
  readonly collapsed?: boolean;
  /** Stable shared-element name when the shell swaps navigation presentations. */
  readonly viewTransitionName?: string;
}

/** Compute up-to-two-letter initials from a workspace name for the avatar fallback. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words.at(0);
  if (!first) return '?';
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  const last = words.at(-1);
  const firstChar = first.at(0);
  const lastChar = last?.at(0);
  /* v8 ignore start -- unreachable: `words` has >= 2 entries here; this only narrows noUncheckedIndexedAccess. */
  if (last === undefined || firstChar === undefined || lastChar === undefined)
    return first.slice(0, 2).toUpperCase();
  /* v8 ignore stop */
  return (firstChar + lastChar).toUpperCase();
}

/** Clamp a raw attention count to a compact, sidebar-friendly label (`99+` ceiling). */
function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/** A small overlapping attention pill rendered next to a workspace avatar. */
function AttentionBadge({
  count,
  label,
}: {
  readonly count: number;
  readonly label: string;
}): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    // The compact geometry is this badge's own: it overlaps an avatar's corner, so it keeps the
    // 16px box and 4px padding rather than Badge's standing `px-2 py-0.5`.
    <Badge aria-label={`${count} ${label}`} className="ring-surface h-4 min-w-4 px-1 ring-2">
      {badgeText(count)}
    </Badge>
  );
}

/** The workspace avatar: an org's accent-tinted initials avatar (or its image). */
function WorkspaceAvatar({
  workspace,
  rail = false,
}: {
  readonly workspace: Workspace;
  readonly rail?: boolean;
}): React.JSX.Element {
  return (
    <Avatar
      data-slot="workspace-avatar"
      className={rail ? 'size-8 rounded-md ring-1' : 'size-6 rounded-md ring-1'}
      style={{ '--tw-ring-color': getOrgAccent(workspace.id) } as React.CSSProperties}
    >
      {workspace.avatar ? <AvatarImage src={workspace.avatar} alt="" /> : null}
      <AvatarFallback className="text-label-small rounded-md">
        {initialsOf(workspace.name)}
      </AvatarFallback>
    </Avatar>
  );
}

/** A single selectable workspace row inside the switcher menu. */
function WorkspaceMenuRow({
  workspace,
  active,
  onSelect,
}: {
  readonly workspace: Workspace;
  readonly active: boolean;
  readonly onSelect: () => void;
}): React.JSX.Element {
  return (
    <DropdownMenuItem
      onSelect={onSelect}
      aria-current={active ? 'true' : undefined}
      // The active workspace is a selected row, so it takes the menu's own selection roles
      // rather than a private surface tone that bypasses them.
      selected={active}
    >
      <WorkspaceAvatar workspace={workspace} />
      {/* A real workspace name can be longer than any menu: "Willie Enterprises (dba Vibe Code
          Cleanup Company)" is 49 characters. It ellipsizes rather than wrapping or widening the
          menu, so `title` carries the full value for the hover/assistive reveal — an ellipsis with
          no way to see what was cut is a name the reader cannot verify they are switching to. */}
      <span title={workspace.name} className="min-w-0 flex-1 truncate">
        {workspace.name}
      </span>
      <AttentionBadge count={workspace.attentionCount ?? 0} label="need attention" />
    </DropdownMenuItem>
  );
}

/**
 * The integrated workspace switcher: the active workspace, one-click switching, and creation.
 *
 * @remarks
 * Must be rendered inside a {@link ContextProvider} (it reads + rebinds the active org). Every
 * org is listed uniformly — there is no Hub entry and no personal/shared partition, so a solo
 * workspace looks identical to a shared one, exactly like Linear's workspace switcher.
 */
export function WorkspaceSwitcher({
  workspaces,
  onSelect,
  onCreate,
  loading = false,
  collapsed = false,
  viewTransitionName,
}: WorkspaceSwitcherProps): React.JSX.Element {
  const { activeOrgId } = useContextState();
  const [open, setOpen] = React.useState(false);
  // Inside the mobile nav drawer, switching or creating must also close the drawer so the
  // destination is visible; `null` (a no-op) on the static desktop rail.
  const dismissDrawer = useShellDrawer();

  const active = React.useMemo(
    () => workspaces.find((w) => w.id === activeOrgId) ?? workspaces.at(0) ?? null,
    [workspaces, activeOrgId],
  );

  const select = React.useCallback(
    (orgId: string): void => {
      setOpen(false);
      dismissDrawer?.();
      onSelect(orgId);
    },
    [dismissDrawer, onSelect],
  );

  const triggerLabel = loading ? 'Loading workspaces' : (active?.name ?? 'Workspace');

  // placeholder: the active workspace's name and avatar — the one value in the sidebar that cannot
  // be known before `GET /v1/orgs` resolves. The trigger *button* itself is static chrome and is
  // always rendered (disabled while the list is unknown); only its identity is stood in for.
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={
            loading ? 'Loading workspaces' : `Workspace: ${triggerLabel}. Switch workspace`
          }
          disabled={loading}
          style={viewTransitionName ? { viewTransitionName } : undefined}
          className={
            collapsed
              ? 'size-10 shrink-0 justify-center px-0 py-0'
              : 'h-auto w-full justify-start gap-2 px-2 py-1.5'
          }
        >
          {loading ? (
            <Skeleton
              className={collapsed ? 'size-8 shrink-0 rounded-md' : 'size-6 shrink-0 rounded-md'}
              aria-hidden="true"
            />
          ) : active ? (
            <WorkspaceAvatar workspace={active} rail={collapsed} />
          ) : (
            <span
              className={
                collapsed
                  ? 'bg-surface-container-high size-8 shrink-0 rounded-md'
                  : 'bg-surface-container-high size-6 shrink-0 rounded-md'
              }
              aria-hidden="true"
            />
          )}
          {collapsed ? null : loading ? (
            <Skeleton className="h-4 w-24" aria-hidden="true" />
          ) : (
            <span
              title={triggerLabel}
              className="text-title-small min-w-0 flex-1 truncate text-left"
            >
              {triggerLabel}
            </span>
          )}
          {loading || collapsed ? null : (
            <ChevronDown aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="lg">
        {/* A calm, real section heading at the menu's default `text-body-medium font-semibold` — not a
            shrunken `text-body-medium` eyebrow. */}
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <WorkspaceMenuRow
            key={w.id}
            workspace={w}
            active={active?.id === w.id}
            onSelect={() => {
              select(w.id);
            }}
          />
        ))}
        {workspaces.length > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          onSelect={() => {
            setOpen(false);
            dismissDrawer?.();
            onCreate();
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          Create workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
