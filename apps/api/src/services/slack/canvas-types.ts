/**
 * `@docket/api` — Shared snapshot types for living read-only Slack Canvases.
 */
import type { Database, SlackBindingTargetKind } from '@docket/db';
import type { VocabularySkin } from '@docket/work/vocabulary';

/** Maximum rows included per Canvas section to keep pinned views concise. */
export const MAX_CANVAS_LIST_ITEMS = 12;

/** Health summary displayed at the top of a living Canvas. */
export interface CanvasHealthInfo {
  readonly value: 'on_track' | 'at_risk' | 'off_track' | null;
  readonly label: string;
  readonly statusName: string | null;
}

/** Active Cycle section payload for a living Canvas. */
export interface CanvasCycleInfo {
  readonly id: string;
  readonly number: number;
  readonly name: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly url: string;
}

/** One milestone row rendered inside a living Canvas. */
export interface CanvasMilestoneInfo {
  readonly id: string;
  readonly name: string;
  readonly targetDate: Date | null;
  readonly projectName: string | null;
  readonly url: string;
  readonly isPrivate?: boolean;
}

/** One open deliverable or work-item row rendered inside a living Canvas. */
export interface CanvasDeliverableInfo {
  readonly id: string;
  readonly kind: 'task' | 'deliverable';
  readonly title: string;
  readonly status: string | null;
  readonly ownerName: string | null;
  readonly dueDate: Date | null;
  readonly url: string;
  readonly isPrivate?: boolean;
}

/** One active blocker edge rendered inside a living Canvas. */
export interface CanvasBlockerInfo {
  readonly id: string;
  readonly blockedTitle: string;
  readonly blockedUrl: string;
  readonly blockingTitle: string;
  readonly blockingStatus: string | null;
  readonly blockingUrl: string;
  readonly isPrivate?: boolean;
}

/** Complete vocabulary-aware snapshot rendered into a read-only Slack Canvas. */
export interface WorkObjectCanvasSnapshot {
  readonly organizationId: string;
  readonly targetKind: SlackBindingTargetKind;
  readonly targetId: string;
  readonly targetName: string;
  readonly targetUrl: string;
  readonly vocabulary?: VocabularySkin | null;
  readonly health: CanvasHealthInfo;
  readonly activeCycle: CanvasCycleInfo | null;
  readonly milestones: readonly CanvasMilestoneInfo[];
  readonly openDeliverables: readonly CanvasDeliverableInfo[];
  readonly blockers: readonly CanvasBlockerInfo[];
  readonly syncedAt: Date;
}

/** Options controlling URL generation and timestamps during snapshot loading. */
export interface LoadCanvasSnapshotOptions {
  readonly webOrigin?: string;
  readonly now?: Date;
  readonly database?: Database;
}
