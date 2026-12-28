import type { ReadyPlanningController } from './daily-planning-controller';

/** Minimal draft task entry read by `ExistingWorkBrowser`. */
export interface DailyWorkBrowserDraftTask {
  readonly taskId: string;
}

/** Minimal draft slice required by `ExistingWorkBrowser`. */
export interface DailyWorkBrowserDraft {
  readonly tasks: readonly DailyWorkBrowserDraftTask[];
}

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
  readonly draft: DailyWorkBrowserDraft;
};
