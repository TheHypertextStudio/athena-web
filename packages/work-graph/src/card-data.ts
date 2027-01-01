/** What the graph an assistant shows is sent, beside the short answer the assistant itself reads. */
import type { WorkGraphOut, WorkGraphScope } from '@docket/work/work-graph-contract';
import type { ViewFilterTerm } from '@docket/work/view-fields';

import type { ZoomLevel } from './camera';
import type { WorkGraphNames } from './catalog';

/**
 * The key this travels under in a tool result's `_meta`. The MCP Apps specification forwards `_meta`
 * to the view and keeps it out of the model's context.
 */
export const WORK_GRAPH_META_KEY = 'docket/workGraph';

/** The work a graph is about. */
export interface GraphSubject {
  readonly kind: 'task' | WorkGraphScope['kind'];
  readonly id: string;
  readonly title: string;
}

/** How far the work asked for has got. */
export interface GraphCounts {
  readonly remaining: number;
  readonly completed: number;
  readonly blocked: number;
}

/** Everything needed to draw one graph and to ask for another like it. */
export interface WorkGraphCardData {
  readonly orgId: string;
  readonly workspace: string;
  /** What the graph is about, or null for the whole workspace. */
  readonly about: GraphSubject | null;
  readonly show: 'remaining' | 'all';
  /** The field to divide by, or null for Projects with nothing around them. */
  readonly groupBy: string | null;
  readonly filters: readonly ViewFilterTerm[];
  readonly search: string;
  /** The item to open on. */
  readonly selectedId: string | null;
  readonly level: ZoomLevel | null;
  /**
   * How much of the work is here. `all` holds every Task asked for, so filters can change without
   * asking again. `filtered` holds only what the filters left. `projects` has no Tasks at all,
   * because there were too many, so opening a Project asks for its Tasks.
   */
  readonly holds: 'all' | 'filtered' | 'projects';
  readonly counts: GraphCounts;
  readonly graph: WorkGraphOut;
  readonly names: WorkGraphNames;
  /** How many open Tasks wait for each Task here, counting those that are not in this graph. */
  readonly waiting: Readonly<Record<string, number>>;
  /** The same graph in Docket, as a path. */
  readonly href: string;
}
