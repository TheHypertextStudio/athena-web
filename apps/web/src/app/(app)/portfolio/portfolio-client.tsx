'use client';

import { EmptyState, InlineBanner, useOwnPageScroll, useShellRail } from '@docket/ui/components';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Minus,
  Plus,
  TuneRounded,
} from '@docket/ui/icons';
import { getOrgAccent } from '@docket/ui/lib/org-accent';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  IconButton,
  Skeleton,
} from '@docket/ui/primitives';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { type JSX, useEffect, useMemo, useState } from 'react';

import { useActiveOrg } from '@/components/active-org';
import {
  buildHubTimelineCatalog,
  buildHubTimelineView,
  hubTimelineRowHref,
} from '@/components/portfolio/hub-timeline-catalog';
import { InitiativeFilterChips } from '@/components/portfolio/initiative-filter-chips';
import { OrgFilterChips, type OrgFilterOption } from '@/components/portfolio/org-filter-chips';
import TimelineCanvas from '@/components/timeline/timeline-canvas';
import {
  type TimelineViewport,
  useTimelineViewport,
} from '@/components/timeline/use-timeline-viewport';
import TimelineDisplaySections from '@/components/timeline/timeline-display-sections';
import type { ViewDisplayState } from '@/components/views/field-catalog';
import { useViewState } from '@/components/views/use-view-state';
import { api } from '@/lib/api';
import type { HubPortfolioSwimlane } from '@/lib/contracts/hub';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';
import { userErrorMessage } from '@/lib/problem';

/**
 * The Hub "Portfolio" surface — one cross-org roadmap timeline.
 *
 * @remarks
 * A Client Component and the caller's flagship cross-org planning view. It reads the aggregated
 * roadmap via `api.v1.hub.portfolio.$get` (org swimlanes → Program lanes → Project bars, each item
 * carrying its originating org) and renders it through the **shared timeline engine** rather than
 * a bespoke roadmap of its own.
 *
 * That sharing is the point. The portfolio and the org Projects lens previously maintained two
 * separate timeline implementations, and the newer one was markedly worse — no real axis, no
 * scale model, empty bars. Both now render {@link TimelineCanvas} over their own
 * `TimelineCatalog`, so the calendar axis, zoom, grouping, markers, and accessibility are written
 * once and improve for both at the same time.
 *
 * - **Org bands** are the grouping — each tenant's slice, contiguous and never merged with another's.
 * - **Programs** surface as row context beside each Project's name.
 * - **Org focus chips** narrow the roadmap to one tenant.
 * - The surface is **read-only**: cross-org rescheduling belongs in the owning org's Projects lens,
 *   so `canSchedule` is false and the canvas renders without drag affordances.
 *
 * The screen owns its loading skeleton, a `role="alert"` error with retry, and a calm empty state,
 * mirroring the Today cockpit so the Hub reads as one product. It stays live without a manual
 * refresh: the dynamic-data layer auto-refetches on window focus and after any mutation.
 */
/** No-op for the canvas's write callbacks: the portfolio is a read-only, cross-org roadmap. */
function noop(): void {
  /* The portfolio never schedules; the owning org's Projects lens does. */
}

/** Derive org focus chip options for every swimlane carrying at least one visible row. */
function computeOrgFilterOptions(
  swimlanes: readonly HubPortfolioSwimlane[],
  orgName: (orgId: string) => string,
): OrgFilterOption[] {
  return swimlanes
    .map((swimlane) => ({
      id: swimlane.organization.id,
      name: swimlane.organization.name || orgName(swimlane.organization.id),
      count:
        swimlane.unassigned.length +
        swimlane.programs.reduce(
          (sum, lane) =>
            sum +
            (lane.projects.length > 0
              ? lane.projects.length
              : lane.program.status === 'active' && lane.activeTaskCount > 0
                ? 1
                : 0),
          0,
        ),
    }))
    .filter((option) => option.count > 0);
}

/**
 * The Portfolio surface: every org's projects on one cross-org roadmap.
 *
 * @remarks
 * Read-only by design — scheduling belongs to the owning org's Projects lens, so the canvas's
 * write callbacks are wired to {@link noop}. Owns its own loading skeleton, `role="alert"` error
 * state with retry, and empty state, and stays live via the query layer's focus/mutation refetch.
 *
 * @returns the portfolio screen.
 */
export default function PortfolioClient(): JSX.Element {
  useOwnPageScroll();
  const { requestCollapsed } = useShellRail();
  useEffect(() => requestCollapsed(), [requestCollapsed]);
  const router = useRouter();
  const { orgName } = useActiveOrg();
  const { display, setDisplay } = useViewState();
  const portfolioQ = useApiQuery(
    apiQueryOptions(
      queryKeys.portfolio(),
      () => api.v1.hub.portfolio.$get({ query: {} }),
      'Could not load your portfolio.',
    ),
  );
  const [focusedOrgId, setFocusedOrgId] = useState<string | null>(null);
  const [activeInitiativeId, setActiveInitiativeId] = useState<string | null>(null);

  const swimlanes = useMemo(() => portfolioQ.data?.swimlanes ?? [], [portfolioQ.data]);
  const initiatives = useMemo(() => portfolioQ.data?.initiatives ?? [], [portfolioQ.data]);
  const visibleInitiatives = useMemo(
    () =>
      focusedOrgId
        ? initiatives.filter((item) => item.organizationId === focusedOrgId)
        : initiatives,
    [focusedOrgId, initiatives],
  );
  const orgNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const swimlane of swimlanes) {
      map.set(
        swimlane.organization.id,
        swimlane.organization.name || orgName(swimlane.organization.id),
      );
    }
    return map;
  }, [orgName, swimlanes]);
  const spotlightedInitiative = useMemo(
    () => visibleInitiatives.find((item) => item.id === activeInitiativeId) ?? null,
    [activeInitiativeId, visibleInitiatives],
  );
  const catalog = useMemo(
    () => buildHubTimelineCatalog(spotlightedInitiative),
    [spotlightedInitiative],
  );
  const applied = useMemo(
    () => buildHubTimelineView(swimlanes, focusedOrgId),
    [focusedOrgId, swimlanes],
  );
  const spans = useMemo(
    () =>
      applied.rows
        .map((row) => catalog.span(row))
        .filter((span): span is NonNullable<typeof span> => span !== null),
    [applied.rows, catalog],
  );
  const viewport = useTimelineViewport(spans, display.scale);
  const orgFilterOptions = useMemo(
    () => computeOrgFilterOptions(swimlanes, orgName),
    [orgName, swimlanes],
  );

  useEffect(() => {
    if (focusedOrgId && !orgFilterOptions.some((option) => option.id === focusedOrgId)) {
      setFocusedOrgId(null);
    }
    if (activeInitiativeId && !visibleInitiatives.some((item) => item.id === activeInitiativeId)) {
      setActiveInitiativeId(null);
    }
  }, [activeInitiativeId, focusedOrgId, orgFilterOptions, visibleInitiatives]);

  const error = portfolioQ.isError
    ? userErrorMessage(portfolioQ.error, 'Could not load the portfolio.')
    : null;
  const showControls = !portfolioQ.isPending && swimlanes.length > 0 && orgFilterOptions.length > 0;

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-4 pb-2 @2xl:px-6 @2xl:pt-4">
        <header className="flex flex-col gap-2 @2xl:flex-row @2xl:flex-wrap @2xl:items-center @2xl:justify-between">
          <h1 className="text-on-surface text-title-large min-w-0">Portfolio</h1>
          {showControls ? (
            <div className="flex shrink-0 flex-wrap items-center gap-1">
              <PortfolioViewportControls viewport={viewport} />
              <span
                aria-hidden="true"
                className="bg-outline-variant/50 mx-1 hidden h-4 w-px @2xl:block"
              />
              {visibleInitiatives.length > 0 ? (
                <InitiativeFilterChips
                  initiatives={visibleInitiatives}
                  orgNames={orgNames}
                  activeInitiativeId={activeInitiativeId}
                  onSelect={setActiveInitiativeId}
                />
              ) : null}
              <PortfolioDisplayMenu
                display={display}
                onDisplayChange={setDisplay}
                viewport={viewport}
              />
            </div>
          ) : null}
        </header>
        {showControls && orgFilterOptions.length > 1 ? (
          <OrgFilterChips
            options={orgFilterOptions}
            focusedOrgId={focusedOrgId}
            onFocus={setFocusedOrgId}
          />
        ) : null}
      </div>
      {error ? (
        <div className="px-3 pt-3 @2xl:px-6">
          <InlineBanner
            tone="critical"
            title="Portfolio did not answer"
            action={{
              label: 'Try again',
              onSelect: () => {
                void portfolioQ.refetch();
              },
            }}
          >
            {error}
          </InlineBanner>
        </div>
      ) : null}
      <PortfolioContent
        loading={portfolioQ.isPending}
        hasSwimlanes={swimlanes.length > 0}
        orgFilterOptions={orgFilterOptions}
        applied={applied}
        catalog={catalog}
        display={display}
        viewport={viewport}
        onActivate={(rowId) => {
          const row = applied.rows.find((entry) => catalog.id(entry) === rowId);
          if (row) router.push(hubTimelineRowHref(row));
        }}
      />
    </div>
  );
}

/** Props for {@link PortfolioContent}. */
interface PortfolioContentProps {
  readonly loading: boolean;
  readonly hasSwimlanes: boolean;
  readonly orgFilterOptions: readonly OrgFilterOption[];
  readonly applied: ReturnType<typeof buildHubTimelineView>;
  readonly catalog: ReturnType<typeof buildHubTimelineCatalog>;
  readonly display: ViewDisplayState;
  readonly viewport: TimelineViewport;
  readonly onActivate: (rowId: string) => void;
}

/** Loading, empty, or rendered timeline state for the Portfolio screen. */
function PortfolioContent({
  loading,
  hasSwimlanes,
  orgFilterOptions,
  applied,
  catalog,
  display,
  viewport,
  onActivate,
}: PortfolioContentProps): JSX.Element {
  if (loading) {
    return (
      <div className="p-3 @2xl:p-6">
        <TimelineSkeleton />
      </div>
    );
  }
  if (!hasSwimlanes) {
    return (
      <div className="p-3 @2xl:p-6">
        <EmptyState
          icon={LayoutGrid}
          title="No roadmap yet"
          body="Once you have projects in flight, they appear here on one shared timeline."
        />
      </div>
    );
  }
  if (orgFilterOptions.length === 0) {
    return (
      <div className="p-3 @2xl:p-6">
        <EmptyState
          icon={LayoutGrid}
          title="Nothing in flight"
          body="Once you have projects in flight, they appear here on one shared timeline."
        />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Release captures crop to the axis, row labels and bars, without the controls above. */}
      <div data-collateral-part="portfolio-bars" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TimelineCanvas
          applied={applied}
          catalog={catalog}
          display={display}
          viewport={viewport}
          noun="Project"
          pluralNoun="Projects"
          canSchedule={false}
          fullBleed
          groupDotColor={getOrgAccent}
          onReschedule={noop}
          onApplyCascade={noop}
          applyingCascade={false}
          onActivate={onActivate}
          onPrefetch={noop}
        />
      </div>
    </div>
  );
}

/** Props for {@link PortfolioViewportControls}. */
interface PortfolioViewportControlsProps {
  readonly viewport: TimelineViewport;
}

/** Compact pan, today, and zoom controls wired to the timeline viewport. */
function PortfolioViewportControls({ viewport }: PortfolioViewportControlsProps): JSX.Element {
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label="Timeline navigation">
      <IconButton
        label="Pan earlier"
        size="sm"
        variant="ghost"
        className="text-on-surface-variant hover:text-on-surface min-h-10 min-w-10 @2xl:min-h-8 @2xl:min-w-8"
        onClick={viewport.panEarlier}
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
      </IconButton>
      <Button
        variant="ghost"
        size="sm"
        className="text-on-surface-variant hover:text-on-surface min-h-10 px-2 @2xl:min-h-8"
        onClick={viewport.resetToToday}
      >
        Today
      </Button>
      <IconButton
        label="Pan later"
        size="sm"
        variant="ghost"
        className="text-on-surface-variant hover:text-on-surface min-h-10 min-w-10 @2xl:min-h-8 @2xl:min-w-8"
        onClick={viewport.panLater}
      >
        <ChevronRight className="size-4" aria-hidden="true" />
      </IconButton>
      <span aria-hidden="true" className="bg-outline-variant/50 mx-1 h-4 w-px" />
      <IconButton
        label="Zoom out"
        size="sm"
        variant="ghost"
        className="text-on-surface-variant hover:text-on-surface min-h-10 min-w-10 @2xl:min-h-8 @2xl:min-w-8"
        onClick={viewport.zoomOut}
      >
        <Minus className="size-4" aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Zoom in"
        size="sm"
        variant="ghost"
        className="text-on-surface-variant hover:text-on-surface min-h-10 min-w-10 @2xl:min-h-8 @2xl:min-w-8"
        onClick={viewport.zoomIn}
      >
        <Plus className="size-4" aria-hidden="true" />
      </IconButton>
    </div>
  );
}

/** Props for {@link PortfolioDisplayMenu}. */
interface PortfolioDisplayMenuProps {
  readonly display: ViewDisplayState;
  readonly onDisplayChange: (display: ViewDisplayState) => void;
  readonly viewport: TimelineViewport;
}

/** The Display menu: the timeline's scale, today, and zoom controls. */
function PortfolioDisplayMenu({
  display,
  onDisplayChange,
  viewport,
}: PortfolioDisplayMenuProps): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-on-surface-variant hover:text-on-surface min-h-10 gap-1.5 @2xl:min-h-8"
        >
          <TuneRounded className="size-4" aria-hidden="true" />
          <span className="hidden @2xl:inline">Display</span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="md">
        <TimelineDisplaySections
          display={display}
          onDisplayChange={onDisplayChange}
          onToday={viewport.resetToToday}
          onZoomIn={viewport.zoomIn}
          onZoomOut={viewport.zoomOut}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Loading placeholder for the roadmap: an axis header strip over a few swimlane bands. */
function TimelineSkeleton(): JSX.Element {
  // placeholder: the roadmap's contents — which time buckets the axis spans (derived from the
  // work's own dates, not the calendar), which organizations and projects become swimlanes, and
  // where each bar starts and ends. The page heading and range controls above are static copy.
  return (
    <div className="border-outline-variant bg-surface-container-low overflow-hidden rounded-xl border">
      <div className="border-outline-variant flex items-center gap-6 border-b px-4 py-2.5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-3 w-12" />
      </div>
      {[0, 1, 2].map((band) => (
        <div key={band} className="border-outline-variant grid grid-cols-[12rem_1fr] border-b">
          <div className="border-outline-variant flex items-center border-r px-4 py-4">
            <Skeleton className="h-4 w-28" />
          </div>
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-8 rounded-md" style={{ width: '60%', marginLeft: '8%' }} />
            <Skeleton className="h-8 rounded-md" style={{ width: '38%', marginLeft: '30%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}
