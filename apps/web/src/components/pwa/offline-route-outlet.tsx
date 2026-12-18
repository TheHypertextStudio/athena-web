'use client';

import { EmptyState } from '@docket/ui/components';
import { CircleAlert } from '@docket/ui/icons';

import type { EntityNavigationSnapshot } from '../../lib/contracts/entity-navigation';
import { useEffect, useState, type ComponentType, type JSX } from 'react';

import { RegionFrame } from '@/components/feedback';
import { OfflineContent } from '@/components/offline-state';
import { TaskDetailLoading } from '@/components/task-detail/task-detail-loading';
import {
  ContainerDetailLoading,
  type ContainerNavigationSnapshot,
} from '@/components/views/entity-snapshot-metadata';
import { useAppLocation } from '@/lib/app-location';
import {
  loadAuthenticatedRouteComponent,
  loadedAuthenticatedRoute,
  parseAuthenticatedRoute,
} from '@/lib/authenticated-route';
import { peekNavigationSnapshot } from '@/lib/navigation-snapshot-runtime';
import { OFFLINE_ROUTES } from '@/lib/offline-routes.generated';
import { useOnlineStatus } from '@/lib/use-online-status';

/**
 * Renders the real page for whatever URL the browser is on, without a document for it.
 *
 * @remarks
 * This is what makes the offline shell more than a waiting room. The service worker answers a
 * navigation it has no cached document for with the shell document; that document boots the app
 * shell, and this component then loads the route's own client component out of the generated table
 * and mounts it. The page reads the persisted TanStack Query cache exactly as it would online, so a
 * task or project loaded earlier renders in full.
 *
 * Nothing here fabricates data. A route whose entity was never loaded renders its own empty state,
 * and the shell's standing offline banner says the whole screen may be stale.
 *
 * **Three things can go wrong, and each has a distinct honest answer.** No route claims the path —
 * the person typed something, or followed a link to a route this build does not have. The route's
 * chunk was never cached, so the dynamic import rejects; that is the case the precached chunk set
 * exists to make rare, and it stays possible for anything excluded from it. Or the chunk is still
 * arriving, which is a frame or two from disk. The first two land on {@link OfflineContent}; the
 * third uses the route's structured loading layout. It preserves the page's geometry for that one
 * browser paint without pretending the deferred document has already loaded.
 */

/** Props for {@link LoadedRoute}. */
interface LoadedRouteProps {
  /** The route's client component, held by the module cache so its identity is stable per route. */
  readonly route: ComponentType;
}

/**
 * Mount a loaded route component.
 *
 * @remarks
 * Both the warmed and the freshly loaded path render through this one element type, so a route
 * that moves from "just loaded" to "warmed" on the next render keeps its state instead of
 * remounting.
 *
 * @param props - The route component to mount.
 * @returns The route's own UI.
 */
function LoadedRoute({ route: Route }: LoadedRouteProps): JSX.Element {
  return <Route />;
}

/** What the outlet knows about the route it is trying to render. */
type OutletState =
  | { readonly pathname: string; readonly status: 'loading' }
  | { readonly pathname: string; readonly status: 'ready'; readonly Component: ComponentType }
  | {
      readonly pathname: string;
      readonly status: 'unavailable';
      readonly reason: 'module' | 'not-found';
    };

/**
 * Load and render the route component for the current URL.
 *
 * @returns The route's own UI, or the offline content state when it cannot be rendered.
 */
export default function OfflineRouteOutlet({
  navigationContext = 'workspace',
}: { readonly navigationContext?: 'workspace' | 'activity' } = {}): JSX.Element | null {
  const { pathname } = useAppLocation();
  const online = useOnlineStatus();
  const [state, setState] = useState<OutletState>({ pathname, status: 'loading' });
  const snapshot = navigationSnapshotForPathname(pathname);
  // A route whose module has already loaded mounts in this very commit. Waiting a commit for state
  // to say "ready" would put a loading frame between the click and the page, and a shared-element
  // transition captures its destination in exactly one commit.
  const match = parseAuthenticatedRoute(pathname);
  const ownedEntry =
    match.kind === 'matched'
      ? OFFLINE_ROUTES.find(
          (route) =>
            route.pattern === match.route.pattern && route.navigationContext === navigationContext,
        )
      : undefined;
  const warmed = ownedEntry ? loadedAuthenticatedRoute(pathname) : undefined;

  useEffect(() => {
    const match = parseAuthenticatedRoute(pathname);
    const entry =
      match.kind === 'matched'
        ? OFFLINE_ROUTES.find(
            (route) =>
              route.pattern === match.route.pattern &&
              route.navigationContext === navigationContext,
          )
        : undefined;

    if (!entry || match.kind !== 'matched') {
      setState({ pathname, status: 'unavailable', reason: 'not-found' });
      return undefined;
    }
    if (loadedAuthenticatedRoute(pathname) !== undefined) return undefined;

    // The pathname can change under us — offline navigation swaps the route without unmounting the
    // shell — so a load that resolves after the person has moved on must not be rendered.
    let current = true;
    setState({ pathname, status: 'loading' });
    // A dynamic import evaluates its module synchronously enough to monopolize the current event
    // turn in development and on cold devices. The snapshot above must get one browser paint before
    // that work begins, or importing a deferred editor defeats local-first navigation.
    const loadTimer = window.setTimeout(() => {
      loadAuthenticatedRouteComponent(match.route.pattern)
        .then((Component) => {
          if (current && Component !== null) {
            setState({ pathname, status: 'ready', Component });
          }
        })
        .catch(() => {
          // The chunk is not in the cache and there is no network to fetch it from. Nothing is broken;
          // this route simply is not available on this device right now.
          if (current) {
            setState({ pathname, status: 'unavailable', reason: 'module' });
          }
        });
    }, 0);

    return () => {
      current = false;
      window.clearTimeout(loadTimer);
    };
  }, [pathname, navigationContext]);

  if (warmed !== undefined) return <LoadedRoute key={pathname} route={warmed} />;
  if (state.pathname !== pathname || state.status === 'loading') {
    return snapshot === null ? null : <NavigationSnapshotLoading snapshot={snapshot} />;
  }
  if (state.status === 'unavailable') {
    if (state.reason === 'not-found') {
      return (
        <RegionFrame>
          <EmptyState frame="none" tone="critical" icon={CircleAlert} title="Page not found" />
        </RegionFrame>
      );
    }
    return <OfflineContent online={online} />;
  }
  // A retained ready state cannot cross layout ownership, even for the same pathname.
  if (!ownedEntry) return null;
  return <LoadedRoute key={pathname} route={state.Component} />;
}

/** Return the route-correlated identity that the source row seeded before history changed. */
function navigationSnapshotForPathname(pathname: string): EntityNavigationSnapshot | null {
  const match = parseAuthenticatedRoute(pathname);
  if (match.kind !== 'matched') return null;

  switch (match.route.pattern) {
    case '/orgs/[orgId]/tasks/[taskId]':
      return matchingSnapshot('task', match.route.params.taskId, match.route.params.orgId);
    case '/orgs/[orgId]/projects/[projectId]':
      return matchingSnapshot('project', match.route.params.projectId, match.route.params.orgId);
    case '/orgs/[orgId]/programs/[programId]':
      return matchingSnapshot('program', match.route.params.programId, match.route.params.orgId);
    case '/orgs/[orgId]/initiatives/[initiativeId]':
      return matchingSnapshot(
        'initiative',
        match.route.params.initiativeId,
        match.route.params.orgId,
      );
    default:
      return null;
  }
}

/** Refuse a cached identity whose entity or organization does not exactly match the requested URL. */
function matchingSnapshot<TTarget extends EntityNavigationSnapshot['target']>(
  target: TTarget,
  id: string,
  organizationId: string,
): Extract<EntityNavigationSnapshot, { readonly target: TTarget }> | null {
  const snapshot = peekNavigationSnapshot(target, id);
  if (snapshot?.target !== target) return null;
  if (snapshot.id !== id || snapshot.organizationId !== organizationId) {
    return null;
  }
  return snapshot as Extract<EntityNavigationSnapshot, { readonly target: TTarget }>;
}

/** Props for {@link NavigationSnapshotLoading}. */
interface NavigationSnapshotLoadingProps {
  /** The identity the source row seeded before history changed. */
  readonly snapshot: EntityNavigationSnapshot;
}

/**
 * Paint the matching detail layout immediately while the detail route module loads.
 *
 * @param props - The {@link NavigationSnapshotLoadingProps}.
 * @returns the entity's own loading surface, stating what the snapshot knows.
 */
function NavigationSnapshotLoading({ snapshot }: NavigationSnapshotLoadingProps): JSX.Element {
  if (snapshot.target === 'task') return <TaskDetailLoading snapshot={snapshot} />;
  return (
    <ContainerDetailLoading
      target={snapshot.target}
      id={snapshot.id}
      entityName={CONTAINER_ENTITY_NAME[snapshot.target]}
      tabCount={snapshot.target === 'initiative' ? 5 : 4}
      snapshot={snapshot}
    />
  );
}

/**
 * The fallback noun for each container's busy region.
 *
 * @remarks
 * This outlet runs before the route module that would read the workspace's own vocabulary, so it
 * names the default. The name is an accessibility label rather than page copy, so it never reaches
 * a reader who has renamed the entity.
 */
const CONTAINER_ENTITY_NAME: Record<ContainerNavigationSnapshot['target'], string> = {
  project: 'Project',
  program: 'Program',
  initiative: 'Initiative',
};
