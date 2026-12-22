/** Every Hub read and Needs you action belongs to a signed-in person. */
import { beforeAll, describe, expect, it } from 'vitest';

import type hubRouter from '../../src/routes/hub';
import { appWithSession, getDb } from '../support/routes-harness';

let hub!: typeof hubRouter;

beforeAll(async () => {
  await getDb();
  hub = (await import('../../src/routes/hub')).default;
});

const CLAIM = { kind: 'review', claimId: 'claim-1' };
const LATER = '2099-01-01T00:00:00.000Z';

const READS = [
  '/preferences',
  '/today?date=2026-12-22',
  '/inbox',
  '/activity',
  '/stream',
  '/portfolio',
  '/highlights?date=2026-12-22',
  '/needs-you',
  '/since',
  '/working',
] as const;

const WRITES: readonly (readonly [string, string, unknown])[] = [
  ['POST', '/needs-you/deferrals', { item: CLAIM, until: LATER }],
  ['POST', '/needs-you/delegations', { item: CLAIM, to: { kind: 'athena' } }],
  ['POST', '/needs-you/returns', { item: CLAIM }],
  ['POST', '/needs-you/answers', { claimId: 'claim-1', answer: 'Yes' }],
  ['POST', '/needs-you/acceptances', { claimId: 'claim-1' }],
  ['POST', '/needs-you/context', { requestId: 'request-1', summary: 'Notes' }],
  ['PUT', '/since', { seenThrough: '2026-12-22T00:00:00.000Z' }],
];

describe('the Hub without a signed-in person', () => {
  it.each(READS)('refuses GET %s', async (path) => {
    const res = await appWithSession(hub, null).request(path);
    expect(res.status).toBe(401);
  });

  it.each(WRITES)('refuses %s %s', async (method, path, body) => {
    const res = await appWithSession(hub, null).request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(401);
  });
});
