/**
 * `@docket/api` — inbound calendar push-notification webhook (mounted OUTSIDE the RPC `AppType`).
 *
 * @remarks
 * `POST /webhooks/calendar/:provider` is a machine edge like `/internal/cron`: Docket
 * registers this URL directly with the provider when it creates a push-notification watch
 * ({@link registerOrRenewWatches}), so no client negotiates a version against it — it is
 * never part of the typed RPC contract and never appears in the OpenAPI spec. Only
 * `'google'` is registered today; any other `:provider` 404s.
 *
 * Google's push notifications are treated as a HINT, not a data source: the request body
 * carries no event data (only the `X-Goog-*` headers matter), so it is never read here.
 * The channel/resource/token headers are validated against the `calendar_layer` row the
 * `X-Goog-Channel-Id` header resolves to ({@link validateGoogleWebhookHeaders}); a mismatch
 * or an unknown channel id 404s without revealing which check failed. The initial
 * `X-Goog-Resource-State: sync` confirmation ping is acknowledged as a no-op. Any other
 * notification triggers a bounded, single-layer sync ({@link syncSingleLayer}) and returns
 * 200 once that completes — layer syncs are small, so blocking briefly on it is fine for v1
 * (see the task brief; a fire-and-forget version is a future optimization if webhook
 * timeouts ever become a problem).
 */
import { calendarConnection, calendarLayer, db, workLocationSyncAccount } from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { validateGoogleWebhookHeaders } from './calendar-google-adapter';
import { syncSingleLayer } from './calendar-sync-engine';
import { createDefaultCalendarSyncModules } from './calendar-sync-modules';
import { env } from '../env';
import { refreshEventTasks } from '../services/event-tasks/reconcile';
import { createGoogleWorkLocationTransport } from '../services/work-location/google-transport';
import {
  drainWorkLocationWrites,
  syncUserWorkLocations,
} from '../services/work-location/sync-engine';

/** Look up the `calendar_layer` row a Google push channel id was registered against. */
async function findLayerByGoogleChannelId(channelId: string): Promise<{
  id: string;
  userId: string;
  watchToken: string | null;
  watchResourceId: string | null;
} | null> {
  const rows = await db
    .select({
      id: calendarLayer.id,
      userId: calendarLayer.userId,
      watchToken: calendarLayer.watchToken,
      watchResourceId: calendarLayer.watchResourceId,
    })
    .from(calendarLayer)
    .where(eq(calendarLayer.watchChannelId, channelId))
    .limit(1);
  return rows[0] ?? null;
}

/** Look up an independent primary-calendar work-location watch channel. */
async function findWorkLocationAccountByGoogleChannelId(channelId: string): Promise<{
  userId: string;
  watchToken: string | null;
  watchResourceId: string | null;
} | null> {
  const row = (
    await db
      .select({
        userId: calendarConnection.userId,
        watchToken: workLocationSyncAccount.watchToken,
        watchResourceId: workLocationSyncAccount.watchResourceId,
      })
      .from(workLocationSyncAccount)
      .innerJoin(
        calendarConnection,
        eq(calendarConnection.id, workLocationSyncAccount.connectionId),
      )
      .where(eq(workLocationSyncAccount.watchChannelId, channelId))
      .limit(1)
  )[0];
  return row ?? null;
}

/** The calendar-webhook app: provider push-notification pings, validated and turned into syncs. */
const calendarWebhook = new Hono().post('/:provider', async (c) => {
  const provider = c.req.param('provider');
  if (provider !== 'google') return c.json({ error: 'not found' }, 404);

  const channelId = c.req.header('x-goog-channel-id');
  const workLocationAccount = channelId
    ? await findWorkLocationAccountByGoogleChannelId(channelId)
    : null;
  if (workLocationAccount) {
    const outcome = validateGoogleWebhookHeaders(
      {
        channelToken: c.req.header('x-goog-channel-token'),
        resourceId: c.req.header('x-goog-resource-id'),
        resourceState: c.req.header('x-goog-resource-state'),
      },
      workLocationAccount,
    );
    if (outcome === 'invalid') return c.json({ error: 'not found' }, 404);
    if (outcome === 'sync') return c.json({ received: true });
    const transport = createGoogleWorkLocationTransport();
    await syncUserWorkLocations(db, { userId: workLocationAccount.userId, transport });
    if (env.WORK_LOCATION_PROJECTION_ENABLED) {
      await drainWorkLocationWrites(db, { userId: workLocationAccount.userId, transport });
    }
    return c.json({ received: true });
  }
  const layer = channelId ? await findLayerByGoogleChannelId(channelId) : null;
  if (!layer) return c.json({ error: 'not found' }, 404);

  const outcome = validateGoogleWebhookHeaders(
    {
      channelToken: c.req.header('x-goog-channel-token'),
      resourceId: c.req.header('x-goog-resource-id'),
      resourceState: c.req.header('x-goog-resource-state'),
    },
    layer,
  );
  if (outcome === 'invalid') return c.json({ error: 'not found' }, 404);
  if (outcome === 'sync') return c.json({ received: true });

  const now = new Date();
  await syncSingleLayer(db, {
    userId: layer.userId,
    layerId: layer.id,
    adapters: createDefaultCalendarSyncModules(),
    now,
  });
  await refreshEventTasks(layer.userId, now);
  return c.json({ received: true });
});

export default calendarWebhook;
