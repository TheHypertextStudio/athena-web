/**
 * `domain packages` — Integration connection health enum shared across integration DTOs.
 */
import { z } from 'zod';

/**
 * Integration connection health.
 *
 * @remarks
 * `pending` is the initial state: the integration exists but its credential has NOT been
 * validated by a real `connect()`, so it must never be shown as connected. Only a successful
 * connect/sync promotes it to `connected`; any failed connect, sync, or token refresh demotes
 * it to `error`. This is the spine of the "never report success when nothing happened" rule.
 */
export const IntegrationStatus = z
  .enum(['pending', 'connected', 'error', 'disconnected'])
  .describe(
    'Connection health: `pending` (created but the credential has NOT been validated by a real `connect()` — must never be shown as connected); `connected` (a successful connect/verify/sync proved a live credential); `error` (a connect, sync, or token refresh failed — see `lastError`); `disconnected` (intentionally severed).',
  );
/** Integration-status value. */
export type IntegrationStatus = z.infer<typeof IntegrationStatus>;
