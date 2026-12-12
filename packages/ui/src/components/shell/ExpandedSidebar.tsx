'use client';

import * as React from 'react';

import { Building, ChevronDown, ChevronLeft, ChevronRight, type LucideIcon } from '../../icons';
import { Button, Text, Tooltip, TooltipContent, TooltipTrigger } from '../../primitives';
import { useContextState } from './ContextProvider';
import { useShellDrawer } from './ShellDrawerContext';
import { SidebarNavItem } from './SidebarNavItem';
import { useSidebarActiveVisibility } from './use-sidebar-active-visibility';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import type { HomeNavKey, Workspace, WorkspaceNavKey } from './workspaces';
import type { NavigationDestinationId, ResolvedNavigationDestination } from './navigation-catalog';
import {
  NAVIGATION_WORKSPACE_TRANSITION_NAME,
  navigationDestinationTransitionName,
} from './navigation-transition';

/** Props for the full labeled sidebar presentation. */
export interface ExpandedSidebarProps {
  readonly workspaces: readonly Workspace[];
  readonly catalog: readonly ResolvedNavigationDestination[];
  readonly unreadCount?: number | undefined;
  readonly draftCount?: number | undefined;
  readonly hrefForHome: (key: Exclude<HomeNavKey, 'search'>) => string;
  readonly hrefForWorkspace: (orgId: string, key: WorkspaceNavKey) => string;
  readonly renderLink: (href: string, children: React.ReactNode) => React.ReactNode;
  readonly onSelectWorkspace: (orgId: string) => void;
  readonly onCreateWorkspace: () => void;
  readonly onOpenSearch: () => void;
  readonly onToggle: () => void;
  readonly loading: boolean;
  readonly personalWorkspace?: boolean | undefined;
  readonly footer?: React.ReactNode | undefined;
}

function destinationHref(
  destination: ResolvedNavigationDestination,
  activeOrgId: string | null,
  hrefForHome: ExpandedSidebarProps['hrefForHome'],
  hrefForWorkspace: ExpandedSidebarProps['hrefForWorkspace'],
): string | null {
  if (destination.group === 'home') {
    return destination.key === 'search'
      ? null
      : hrefForHome(destination.key as Exclude<HomeNavKey, 'search'>);
  }
  return activeOrgId ? hrefForWorkspace(activeOrgId, destination.key as WorkspaceNavKey) : null;
}

function RowBody({
  icon: Icon,
  label,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
}): React.JSX.Element {
  return (
    <>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate">{label}</span>
    </>
  );
}

/** The settled empty workspace treatment for someone who belongs to no workspace. */
function WorkspaceEmpty(): React.JSX.Element {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-4 text-center">
      <span
        aria-hidden="true"
        className="bg-surface-container-high text-on-surface-variant flex size-9 items-center justify-center rounded-full"
      >
        <Building className="size-5" />
      </span>
      <Text as="p" token="title-small">
        No workspace yet
      </Text>
      <Text as="p" token="body-medium" tone="muted">
        Switch into a workspace to see its projects and tasks here.
      </Text>
    </div>
  );
}

/** A count a destination carries, with the noun its accessible name reads it as. */
interface DestinationBadge {
  readonly badge?: number | undefined;
  readonly badgeLabel?: string | undefined;
}

/** The badge a home destination shows: Inbox counts unread items, Drafts counts drafts. */
function destinationBadge(
  id: NavigationDestinationId,
  unreadCount: number | undefined,
  draftCount: number | undefined,
): DestinationBadge {
  if (id === 'home:inbox') return { badge: unreadCount, badgeLabel: 'unread' };
  if (id === 'home:drafts') return { badge: draftCount, badgeLabel: 'drafts' };
  return {};
}

/** Workspace section header + link list, collapsing behind More tools on personal spaces. */
function WorkspaceSection({
  activeOrgId,
  personalWorkspace,
  workspaceDestinations,
  workspacesCount,
  loading,
  hrefForHome,
  hrefForWorkspace,
  renderLink,
  onNavActivate,
}: {
  readonly activeOrgId: string | null;
  readonly personalWorkspace: boolean;
  readonly workspaceDestinations: readonly ResolvedNavigationDestination[];
  readonly workspacesCount: number;
  readonly loading: boolean;
  readonly hrefForHome: ExpandedSidebarProps['hrefForHome'];
  readonly hrefForWorkspace: ExpandedSidebarProps['hrefForWorkspace'];
  readonly renderLink: ExpandedSidebarProps['renderLink'];
  readonly onNavActivate: (event: React.MouseEvent<HTMLElement>) => void;
}): React.JSX.Element {
  const hasActiveWorkspaceDest = workspaceDestinations.some((destination) => destination.active);
  const collapseWorkspaceTools = personalWorkspace && Boolean(activeOrgId);
  const [moreToolsOpen, setMoreToolsOpen] = React.useState(false);
  const showWorkspaceList = !collapseWorkspaceTools || hasActiveWorkspaceDest || moreToolsOpen;

  return (
    <>
      {collapseWorkspaceTools ? (
        <div className="mt-4 mb-1 px-1">
          <Button
            type="button"
            variant="ghost"
            controlSize="sm"
            aria-expanded={showWorkspaceList}
            onClick={() => {
              setMoreToolsOpen((open) => !open);
            }}
            className="text-on-surface-variant hover:text-on-surface w-full justify-between px-2"
          >
            <span>More tools</span>
            {showWorkspaceList ? (
              <ChevronDown aria-hidden="true" className="size-4" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-4" />
            )}
          </Button>
        </div>
      ) : (
        <Text as="p" token="title-small" tone="muted" className="mt-4 mb-1 px-3">
          Workspace
        </Text>
      )}
      {activeOrgId ? (
        showWorkspaceList ? (
          <nav aria-label="Workspace" className="flex flex-col space-y-0.5" onClick={onNavActivate}>
            {workspaceDestinations.map((destination) => {
              const href = destinationHref(destination, activeOrgId, hrefForHome, hrefForWorkspace);
              if (!href) return null;
              const item = (
                <SidebarNavItem
                  key={destination.id}
                  label={destination.label}
                  icon={destination.icon}
                  active={destination.active}
                  asChild
                >
                  {renderLink(href, <RowBody icon={destination.icon} label={destination.label} />)}
                </SidebarNavItem>
              );
              return destination.rail ? (
                <div
                  key={destination.id}
                  style={{
                    viewTransitionName: navigationDestinationTransitionName(destination.id),
                  }}
                >
                  {item}
                </div>
              ) : (
                item
              );
            })}
          </nav>
        ) : null
      ) : loading || workspacesCount > 0 ? (
        <nav aria-label="Workspace" className="flex flex-col space-y-0.5">
          {workspaceDestinations.map((destination) => (
            <SidebarNavItem
              key={destination.id}
              label={destination.label}
              icon={destination.icon}
              disabled
            />
          ))}
        </nav>
      ) : (
        <WorkspaceEmpty />
      )}
    </>
  );
}

function useActiveSidebarRegion(
  activeOrgId: string | null,
  loading: boolean,
  catalog: readonly ResolvedNavigationDestination[],
): React.RefObject<HTMLDivElement | null> {
  const region = React.useRef<HTMLDivElement>(null);
  const activeKey = `${activeOrgId}:${loading}:${catalog
    .filter((destination) => destination.active)
    .map((destination) => destination.id)
    .join('|')}`;
  useSidebarActiveVisibility(region, activeKey);
  return region;
}

function useNavigationDismiss(
  dismissDrawer: ReturnType<typeof useShellDrawer>,
): (event: React.MouseEvent<HTMLElement>) => void {
  return React.useCallback(
    (event: React.MouseEvent<HTMLElement>): void => {
      if (dismissDrawer && (event.target as HTMLElement).closest('a,button')) dismissDrawer();
    },
    [dismissDrawer],
  );
}

/** The browse-oriented sidebar shown on desktop and inside the mobile drawer. */
export function ExpandedSidebar({
  workspaces,
  catalog,
  unreadCount,
  draftCount,
  hrefForHome,
  hrefForWorkspace,
  renderLink,
  onSelectWorkspace,
  onCreateWorkspace,
  onOpenSearch,
  onToggle,
  loading,
  personalWorkspace = false,
  footer,
}: ExpandedSidebarProps): React.JSX.Element {
  const { activeOrgId } = useContextState();
  const dismissDrawer = useShellDrawer();
  const scrollRegion = useActiveSidebarRegion(activeOrgId, loading, catalog);
  const homeDestinations = catalog.filter((destination) => destination.group === 'home');
  const workspaceDestinations = catalog.filter((destination) => destination.group === 'workspace');
  const handleNavActivate = useNavigationDismiss(dismissDrawer);

  return (
    <aside
      aria-label="Navigation"
      className="text-on-surface flex h-full w-full shrink-0 flex-col p-2 motion-reduce:transition-none lg:w-60 lg:transition-[width] lg:duration-200 lg:ease-out"
    >
      <div className="flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          <WorkspaceSwitcher
            workspaces={workspaces}
            onSelect={onSelectWorkspace}
            onCreate={onCreateWorkspace}
            loading={loading}
            viewTransitionName={NAVIGATION_WORKSPACE_TRANSITION_NAME}
          />
        </div>
        {dismissDrawer === null ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                iconOnly
                controlSize="xl"
                aria-label="Collapse navigation"
                aria-pressed={false}
                data-shell-sidebar-toggle="true"
                onClick={onToggle}
                className="text-on-surface-variant hover:text-on-surface hidden shrink-0 lg:inline-flex"
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">Collapse navigation</TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      <div
        ref={scrollRegion}
        data-testid="sidebar-scroll-region"
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <nav
          aria-label="Home"
          className="flex flex-col space-y-0.5 pt-2"
          onClick={handleNavActivate}
        >
          {homeDestinations.map((destination) => {
            const href = destinationHref(destination, activeOrgId, hrefForHome, hrefForWorkspace);
            if (destination.group === 'home' && destination.key === 'search') {
              return (
                <div
                  key={destination.id}
                  style={{
                    viewTransitionName: navigationDestinationTransitionName(destination.id),
                  }}
                >
                  <SidebarNavItem
                    label={destination.label}
                    icon={destination.icon}
                    onSelect={onOpenSearch}
                    disabled={loading}
                  />
                </div>
              );
            }
            if (!href) return null;
            return (
              <div
                key={destination.id}
                style={{ viewTransitionName: navigationDestinationTransitionName(destination.id) }}
              >
                <SidebarNavItem
                  label={destination.label}
                  icon={destination.icon}
                  active={destination.active}
                  {...destinationBadge(destination.id, unreadCount, draftCount)}
                  asChild
                >
                  {renderLink(href, <RowBody icon={destination.icon} label={destination.label} />)}
                </SidebarNavItem>
              </div>
            );
          })}
        </nav>

        <WorkspaceSection
          activeOrgId={activeOrgId}
          personalWorkspace={personalWorkspace}
          workspaceDestinations={workspaceDestinations}
          workspacesCount={workspaces.length}
          loading={loading}
          hrefForHome={hrefForHome}
          hrefForWorkspace={hrefForWorkspace}
          renderLink={renderLink}
          onNavActivate={handleNavActivate}
        />

        {dismissDrawer !== null && footer ? <div className="pt-2">{footer}</div> : null}
      </div>

      {dismissDrawer === null && footer ? <div className="shrink-0 pt-2">{footer}</div> : null}
    </aside>
  );
}
