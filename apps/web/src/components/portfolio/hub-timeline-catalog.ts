/**
 * The Hub Portfolio's {@link TimelineCatalog} — how a cross-org Project bar plots on a time axis.
 *
 * @remarks
 * The portfolio is the shared timeline engine's **second consumer**, and that is the point: an
 * abstraction validated against one caller is just that caller's code with a type parameter. The
 * Hub exercises a materially different shape from the Projects lens — rows arrive pre-grouped by
 * organization rather than by a view field, health is a free-form wire string rather than a
 * checked enum, no dependency graph is available, and the surface is read-only — so anything the
 * engine had quietly assumed about Projects surfaces here.
 *
 * Like every catalog this is a pure projection with no state and no writes.
 */
import type {
  HubInitiativeSummary,
  HubPortfolioSwimlane,
  HubProgramLane,
  HubProjectBar,
} from '../../lib/contracts/hub';

import {
  type TimelineBarBadge,
  type TimelineCatalog,
  type TimelineMarker,
  type TimelineTint,
  resolveSpan,
} from '@/components/timeline/timeline-catalog';
import { parseDate } from '@/components/timeline/time-scale';
import type { AppliedView } from '@/components/views/apply-view';

/** A Project bar row inside the Hub portfolio timeline. */
export interface HubTimelineProjectRow {
  /** Discriminant distinguishing Project bars from ongoing Program rows. */
  readonly kind?: 'project';
  /** The project bar. */
  readonly bar: HubProjectBar;
  /** The Program id the bar is filed under, or `null` when it is program-less. */
  readonly programId?: HubProgramLane['program']['id'] | null;
  /** The Program the bar is filed under, or `null` when it is program-less. */
  readonly programName: string | null;
}

/** An active zero-Project Program lane rendered as an ongoing row. */
export interface HubTimelineProgramRow {
  /** Discriminant distinguishing ongoing Program rows from Project bars. */
  readonly kind: 'program';
  /** The Program lane metadata and active task count. */
  readonly lane: HubProgramLane;
}

/**
 * A portfolio row paired with the Program lane it sits in, or an active ongoing Program row.
 *
 * @remarks
 * The Hub's nesting (org → program → project) is flattened to one level here, with the Program
 * carried alongside each bar so it can still be surfaced as row context. Active Programs with
 * active tasks and no in-flight Projects remain visible as ongoing rows.
 */
export type HubTimelineRow = HubTimelineProjectRow | HubTimelineProgramRow;

/** Narrow the Hub's free-form health string onto the engine's domain-free tone vocabulary. */
function tintForHealth(health: string | null | undefined): TimelineTint {
  if (health === 'on_track') return 'positive';
  if (health === 'at_risk') return 'caution';
  if (health === 'off_track') return 'critical';
  return 'neutral';
}

/** Title-case a lifecycle status for display (Hub statuses are free-form per org). */
function statusLabel(status: string): string {
  if (status.length === 0) return 'Unknown';
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
}

/** Format the ongoing lane label for an active zero-Project Program. */
function ongoingProgramLabel(activeTaskCount: number): string {
  return `Ongoing · ${String(activeTaskCount)} active ${activeTaskCount === 1 ? 'task' : 'tasks'}`;
}

/** Return whether a row matches the currently spotlighted Initiative. */
function isRowSpotlighted(row: HubTimelineRow, initiative: HubInitiativeSummary): boolean {
  if (row.kind === 'program') {
    return initiative.programIds.includes(row.lane.program.id);
  }
  return (
    initiative.projectIds.includes(row.bar.id) ||
    (row.programId != null && initiative.programIds.includes(row.programId))
  );
}

/** Build trailing bar badges for live agent runs and pending approvals. */
function projectBarBadges(bar: HubProjectBar): readonly TimelineBarBadge[] {
  const badges: TimelineBarBadge[] = [];
  if (bar.pendingApprovalCount > 0) {
    badges.push({
      id: `${bar.id}:approvals`,
      label: `${String(bar.pendingApprovalCount)} approval${bar.pendingApprovalCount === 1 ? '' : 's'}`,
      tone: 'critical',
    });
  }
  if (bar.activeAgentCount > 0) {
    badges.push({
      id: `${bar.id}:agents`,
      label: `${String(bar.activeAgentCount)} agent${bar.activeAgentCount === 1 ? '' : 's'}`,
      tone: 'active',
    });
  }
  return badges;
}

function laneRows(lane: HubProgramLane): HubTimelineRow[] {
  if (lane.projects.length === 0) {
    return lane.program.status === 'active' && lane.activeTaskCount > 0
      ? [{ kind: 'program', lane }]
      : [];
  }
  return lane.projects.map((bar) => ({
    kind: 'project',
    bar,
    programId: lane.program.id,
    programName: lane.program.name,
  }));
}

/**
 * Flatten the Hub's org swimlanes into an {@link AppliedView} the shared engine can render.
 *
 * @remarks
 * Each organization becomes one group band, so a tenant's slice of the roadmap stays contiguous
 * and never merges with another's. Active Programs with `activeTaskCount > 0` stay visible as
 * ongoing rows even when they have no in-flight Projects.
 *
 * @param swimlanes - The `api.v1.hub.portfolio` swimlanes.
 * @param focusedOrgId - When set, restrict the view to that organization's band.
 * @returns the grouped rows, ready for the timeline canvas.
 */
export function buildHubTimelineView(
  swimlanes: readonly HubPortfolioSwimlane[],
  focusedOrgId: string | null,
): AppliedView<HubTimelineRow> {
  const groups = [];
  const all: HubTimelineRow[] = [];

  for (const swimlane of swimlanes) {
    if (focusedOrgId !== null && swimlane.organization.id !== focusedOrgId) continue;
    const unassigned: HubTimelineRow[] = swimlane.unassigned.map((bar) => ({
      kind: 'project',
      bar,
      programId: null,
      programName: null,
    }));
    const rows = [...unassigned, ...swimlane.programs.flatMap(laneRows)];
    if (rows.length === 0) continue;
    all.push(...rows);
    groups.push({ id: swimlane.organization.id, label: swimlane.organization.name, rows });
  }

  return { rows: all, groups };
}

/** Return the detail route for a flattened portfolio row. */
export function hubTimelineRowHref(row: HubTimelineRow): string {
  if (row.kind === 'program') {
    return `/orgs/${row.lane.program.organizationId}/programs/${row.lane.program.id}`;
  }
  return `/orgs/${row.bar.organizationId}/projects/${row.bar.id}`;
}

/**
 * Build the Hub Portfolio timeline catalog.
 *
 * @param spotlightedInitiative - When set, dim rows outside this Initiative without hiding them.
 * @returns the {@link TimelineCatalog} for flattened portfolio rows.
 */
export function buildHubTimelineCatalog(
  spotlightedInitiative: HubInitiativeSummary | null = null,
): TimelineCatalog<HubTimelineRow> {
  return {
    id: (row) => (row.kind === 'program' ? `program:${row.lane.program.id}` : row.bar.id),
    label: (row) => (row.kind === 'program' ? row.lane.program.name : row.bar.name),
    sublabel: (row) =>
      row.kind === 'program' ? ongoingProgramLabel(row.lane.activeTaskCount) : row.programName,
    href: hubTimelineRowHref,
    span: (row) =>
      row.kind === 'program'
        ? null
        : resolveSpan(parseDate(row.bar.startDate), parseDate(row.bar.targetDate)),
    markers: (row): readonly TimelineMarker[] => {
      if (row.kind === 'program') return [];
      const markers: TimelineMarker[] = [];
      for (const milestone of row.bar.milestones) {
        const at = parseDate(milestone.targetDate);
        if (at === null) continue;
        markers.push({ id: milestone.id, name: milestone.name, at });
      }
      return markers;
    },
    tint: (row) => tintForHealth(row.kind === 'program' ? row.lane.program.health : row.bar.health),
    progress: (row) => {
      if (row.kind === 'program' || row.bar.totalTaskCount <= 0) return null;
      return Math.min(1, row.bar.completedTaskCount / row.bar.totalTaskCount);
    },
    badges: (row) => (row.kind === 'program' ? [] : projectBarBadges(row.bar)),
    dimmed: spotlightedInitiative
      ? (row) => !isRowSpotlighted(row, spotlightedInitiative)
      : undefined,
    emptyLaneLabel: (row) =>
      row.kind === 'program' ? ongoingProgramLabel(row.lane.activeTaskCount) : undefined,
    // Dependency edges are an org-scoped concept; the cross-org read does not resolve them.
    edges: () => ({ blockedBy: [], blocks: [] }),
    statusLabel: (row) =>
      statusLabel(row.kind === 'program' ? row.lane.program.status : row.bar.status),
    interaction: (row) => {
      if (row.kind === 'program') {
        return {
          object: {
            kind: 'program',
            id: row.lane.program.id,
            organizationId: row.lane.program.organizationId,
            title: row.lane.program.name,
          },
          dragDisabled: true,
          actionScope: 'reference',
        };
      }
      return {
        object: {
          kind: 'project',
          id: row.bar.id,
          organizationId: row.bar.organizationId,
          title: row.bar.name,
        },
        dragDisabled: true,
        actionScope: 'reference',
      };
    },
  };
}
