import type { ReadyPlanningController } from './daily-planning-controller';

/** Minimal controller contract required by `ExistingWorkBrowser`. */
export type DailyWorkBrowserController = Pick<
  ReadyPlanningController,
  | 'search'
  | 'setSearch'
  | 'searchQ'
  | 'workScope'
  | 'setWorkScope'
  | 'workOrganization'
  | 'setWorkOrganization'
  | 'dueOnly'
  | 'setDueOnly'
  | 'timezone'
  | 'addTask'
  | 'addTasks'
> & {
  readonly draft: { readonly tasks: readonly { readonly taskId: string }[] };
};
