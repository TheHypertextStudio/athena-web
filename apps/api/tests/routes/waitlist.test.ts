import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { buildCorsMiddleware } from '../../src/cors';
import { onError } from '../../src/error';
import type { AppEnv } from '../../src/context';
import waitlistRoutes, { PUBLIC_WAITLIST_PATH } from '../../src/routes/waitlist';
import { getDb } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

function source(relative: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8');
}

let counter = 0;
function uniqEmail(tag: string): string {
  counter += 1;
  return `Waitlist.${tag}.${Date.now().toString(36)}.${counter}@Example.COM`;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

describe('public waitlist route', () => {
  it('mounts outside the /v1 app and declares credential-free CORS', () => {
    const server = source('server.ts');
    const cors = source('cors.ts');
    const mount = `server.route('${PUBLIC_WAITLIST_PATH}', waitlistRoutes);`;

    expect(PUBLIC_WAITLIST_PATH).toBe('/v1/public/waitlist');
    expect(server).toContain(mount);
    expect(server.indexOf(mount)).toBeLessThan(server.indexOf("server.route('/', app);"));
    expect(cors).toContain(`'${PUBLIC_WAITLIST_PATH}'`);
    expect(cors).toContain('PUBLIC_WAITLIST_PATHS');
  });

  it('inserts a normalized waitlist entry and stays idempotent on repeat submissions', async () => {
    const { Hono } = await import('hono');
    const app = new Hono<AppEnv>();
    app.onError(onError);
    app.route(PUBLIC_WAITLIST_PATH, waitlistRoutes);

    const email = uniqEmail('athena');
    const first = await app.request(PUBLIC_WAITLIST_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, product: 'athena', source: 'athena-site' }),
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(await first.json()).toEqual({ ok: true, status: 'joined' });

    const second = await app.request(PUBLIC_WAITLIST_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.toLowerCase(), product: 'athena', source: 'hero' }),
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, status: 'already_joined' });

    const rows = await db
      .select()
      .from(schema.waitlistEntry)
      .where(
        and(
          eq(schema.waitlistEntry.product, 'athena'),
          eq(schema.waitlistEntry.normalizedEmail, email.toLowerCase()),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email).toBe(email);
  });

  it('rejects malformed email payloads with validation error', async () => {
    const { Hono } = await import('hono');
    const app = new Hono<AppEnv>();
    app.onError(onError);
    app.route(PUBLIC_WAITLIST_PATH, waitlistRoutes);

    const response = await app.request(PUBLIC_WAITLIST_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', product: 'athena' }),
    });
    expect(response.status).toBe(422);
  });

  it('answers anonymous cross-origin preflight requests cleanly', async () => {
    const { Hono } = await import('hono');
    const app = new Hono<AppEnv>();
    app.use('*', buildCorsMiddleware(['https://clearthedocket.com']));
    app.post(PUBLIC_WAITLIST_PATH, (c) => c.json({ ok: true }));

    const preflight = await app.request(PUBLIC_WAITLIST_PATH, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://athena-site-preview.hypertext-studio.workers.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
});
