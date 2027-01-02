/** The privacy policy says stored Slack events are deleted after 30 days. This covers that. */
import { resolve } from 'node:path';

import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type CronApp from '../../src/routes/cron';

const MIGRATIONS = resolve(import.meta.dirname, '../../../../packages/db/drizzle');
const DAY_MS = 24 * 60 * 60 * 1000;
let schema!: typeof DbModule;
let cron!: typeof CronApp;

beforeAll(async () => {
  process.env['DATABASE_URL'] = 'pglite://memory://';
  process.env['APP_MODE'] = 'test';
  process.env['NODE_ENV'] = 'test';
  process.env['SKIP_ENV_VALIDATION'] = '1';
  process.env['CRON_SECRET'] = 'test-cron-secret';
  schema = await import('@docket/db');
  await migrate(schema.db as never, { migrationsFolder: MIGRATIONS });
  cron = (await import('../../src/routes/cron')).default;
});

/** Store one delivery received the given number of days ago. */
async function storeDelivery(provider: string, daysAgo: number): Promise<void> {
  await schema.db.insert(schema.inboundEvent).values({
    provider,
    externalEventId: `${provider}-${daysAgo}`,
    eventType: 'link_shared',
    payload: { event: { text: 'Ship it' } },
    receivedAt: new Date(Date.now() - daysAgo * DAY_MS),
  });
}

describe('the daily sweep and stored Slack events', () => {
  it('deletes Slack deliveries older than 30 days and keeps everything else', async () => {
    await storeDelivery('slack', 31);
    await storeDelivery('slack_agent', 45);
    await storeDelivery('slack', 29);
    await storeDelivery('github', 400);

    const response = await cron.request('/lifecycle-sweep', {
      method: 'POST',
      headers: { authorization: 'Bearer test-cron-secret' },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ expiredSlackEvents: { deleted: 2 } });
    const kept = await schema.db
      .select({ id: schema.inboundEvent.externalEventId })
      .from(schema.inboundEvent);
    expect(kept.map((row) => row.id).sort()).toEqual(['github-400', 'slack-29']);
  });
});
