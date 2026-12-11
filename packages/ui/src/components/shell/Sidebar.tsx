'use client';

/**
 * `@docket/ui` — the shell navigation adapter.
 *
 * The host supplies routes and workspace actions. This component resolves vocabulary once, builds
 * the shared catalog once, and selects the full browse sidebar or compact Material 3 rail.
 */
import * as React from 'react';

import { TooltipProvider } from '../../primitives';
import { useContextState } from './ContextProvider';
import { useShellDrawer } from './ShellDrawerContext';
import { useShellSidebar } from './ShellSidebarContext';
import { ExpandedSidebar } from './ExpandedSidebar';
import { NavigationRail } from './NavigationRail';
import type { OpenTab } from './tab-types';
import type { NavigationCustomization } from './navigation-catalog';
import { useNavigationCatalog } from './use-navigation-catalog';
import type { HomeNavKey, Workspace, WorkspaceNavKey } from './workspaces';

/** Props supplied by the application shell to every navigation presentation. */
export interface SidebarProps {
  readonly workspaces: readonly Workspace[];
  readonly activeHomeKey?: HomeNavKey | undefined;
  readonly activeWorkspaceKey?: WorkspaceNavKey | undefined;
  readonly unreadCount?: number | undefined;
  /**
   * How many composer drafts the person can return to. The Drafts destination is listed only
   * while this is above zero, and carries the count as its badge.
   */
  readonly draftCount?: number | undefined;
  /** The person's sidebar arrangement (Hub preferences `navigation`), shared with every client. */
  readonly navigationCustomization?: NavigationCustomization | undefined;
  readonly recentDocuments?: readonly OpenTab[] | undefined;
  readonly activeDocumentKey?: string | undefined;
  /** Render a document's product-owned identity in the collapsed rail. */
  readonly renderRecentDocumentIcon?: ((document: OpenTab) => React.ReactNode) | undefined;
  readonly hrefForHome: (key: Exclude<HomeNavKey, 'search'>) => string;
  readonly hrefForWorkspace: (orgId: string, key: WorkspaceNavKey) => string;
  readonly renderLink: (href: string, children: React.ReactNode) => React.ReactNode;
  readonly onSelectWorkspace: (orgId: string) => void;
  readonly onCreateWorkspace: () => void;
  readonly onOpenSearch: () => void;
  readonly loading?: boolean | undefined;
  readonly personalWorkspace?: boolean | undefined;
  readonly footer?: React.ReactNode | undefined;
}

/** Select the full browse sidebar or compact rail without duplicating the navigation model. */
export function Sidebar({
  workspaces,
  activeHomeKey,
  activeWorkspaceKey,
  unreadCount,
  draftCount = 0,
  navigationCustomization,
  recentDocuments = [],
  activeDocumentKey,
  renderRecentDocumentIcon,
  hrefForHome,
  hrefForWorkspace,
  renderLink,
  onSelectWorkspace,
  onCreateWorkspace,
  onOpenSearch,
  loading = false,
  personalWorkspace = false,
  footer,
}: SidebarProps): React.JSX.Element {
  const { activeOrgId } = useContextState();
  const dismissDrawer = useShellDrawer();
  const { collapsed: shellCollapsed, onToggle } = useShellSidebar();
  const collapsed = shellCollapsed && dismissDrawer === null;
  const catalog = useNavigationCatalog({
    activeHomeKey,
    activeWorkspaceKey,
    activeOrgId,
    personalWorkspace,
    draftCount,
    customization: navigationCustomization,
  });

  return (
    <TooltipProvider>
      {collapsed ? (
        <NavigationRail
          workspaces={workspaces}
          catalog={catalog}
          activeOrgId={activeOrgId}
          unreadCount={unreadCount}
          recentDocuments={recentDocuments}
          activeDocumentKey={activeDocumentKey}
          renderRecentDocumentIcon={renderRecentDocumentIcon}
          hrefForHome={hrefForHome}
          hrefForWorkspace={hrefForWorkspace}
          renderLink={renderLink}
          onSelectWorkspace={onSelectWorkspace}
          onCreateWorkspace={onCreateWorkspace}
          onOpenSearch={onOpenSearch}
          onToggle={onToggle}
          loading={loading}
          footer={footer}
        />
      ) : (
        <ExpandedSidebar
          workspaces={workspaces}
          catalog={catalog}
          unreadCount={unreadCount}
          draftCount={draftCount}
          hrefForHome={hrefForHome}
          hrefForWorkspace={hrefForWorkspace}
          renderLink={renderLink}
          onSelectWorkspace={onSelectWorkspace}
          onCreateWorkspace={onCreateWorkspace}
          onOpenSearch={onOpenSearch}
          onToggle={onToggle}
          loading={loading}
          personalWorkspace={personalWorkspace}
          footer={footer}
        />
      )}
    </TooltipProvider>
  );
}
