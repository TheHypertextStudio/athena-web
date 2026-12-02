/**
 * `@docket/api` — tasks router (mounted at `/v1/orgs/:orgId/tasks`).
 *
 * Thin composed entrypoint assembling lifecycle, read, expansion, update, state,
 * dependency, activity, attachment, and template sub-routers while preserving
 * chained Hono RPC type inference.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';

import { attachmentRoutes } from './attachment-routes';
import { taskActivityRoutes } from './task-activity-routes';
import { taskDependencyRoutes } from './task-dependency-routes';
import { taskStateRoutes } from './task-state-routes';
import { taskExpansionRoutes } from './tasks/expansion-routes';
import { taskLifecycleRoutes } from './tasks/lifecycle-routes';
import { taskReadRoutes } from './tasks/read-routes';
import { taskUpdateRoutes } from './tasks/update-routes';
import { workTemplateAssignmentRoutes } from './work-template-assignment';
import { workTemplateCaptureRoutes } from './work-template-capture';

/** Tasks router: lifecycle (create/list/detail/update/archive/state) + subtasks + dependencies. */
const tasks = new Hono<AppEnv>()
  .route('/', workTemplateAssignmentRoutes('task'))
  .route('/', workTemplateCaptureRoutes('task'))
  .route('/', taskLifecycleRoutes)
  .route('/', taskExpansionRoutes)
  .route('/', taskReadRoutes)
  .route('/', taskUpdateRoutes)
  .route('/', taskStateRoutes)
  .route('/', taskDependencyRoutes)
  .route('/', taskActivityRoutes)
  .route('/', attachmentRoutes);

export default tasks;
