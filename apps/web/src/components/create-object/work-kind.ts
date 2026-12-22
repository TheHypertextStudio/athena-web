import { FolderKanban, Layers, type LucideIcon, TaskAlt, Target } from '@docket/ui/icons';

/** The kinds of work one composer can switch between. */
export type WorkKind = 'task' | 'project' | 'initiative' | 'program';

/** Every switchable kind, from the smallest unit of work to the largest. */
export const WORK_KINDS: readonly WorkKind[] = ['task', 'project', 'initiative', 'program'];

/** The glyph each kind carries everywhere else in the product. */
export const WORK_KIND_ICON: Readonly<Record<WorkKind, LucideIcon>> = {
  task: TaskAlt,
  project: FolderKanban,
  initiative: Target,
  program: Layers,
};
