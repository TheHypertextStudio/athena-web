/**
 * `@docket/api` — Aggregate Initiative overview and detail router.
 *
 * Thin composed entrypoint assembling the overview, deferred relationships, bounded detail
 * aggregate, and full aggregate sub-routers while preserving Hono RPC inferred route types.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';

import { aggregateRoutes } from './initiative-aggregates/aggregate';
import { aggregateDetailRoutes } from './initiative-aggregates/aggregate-detail';
import { overviewRoutes } from './initiative-aggregates/overview';
import initiativeReadiness from './initiative-readiness';
import { relationshipsRoutes } from './initiative-aggregates/relationships';

/** Aggregate Initiative router, mounted before the `/:id` core route. */
const initiativeAggregates = new Hono<AppEnv>()
  .route('/', overviewRoutes)
  .route('/', relationshipsRoutes)
  .route('/', initiativeReadiness)
  .route('/', aggregateDetailRoutes)
  .route('/', aggregateRoutes);

export default initiativeAggregates;
