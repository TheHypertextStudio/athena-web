/** A deployment that withholds a connector refuses Google consent for that connector's scopes. */
import { resolve } from 'node:path';

import { GOOGLE_CONNECTOR_SCOPES } from '@docket/identity-access/google-oauth-contract';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it } from 'vitest';

const ORIGIN = 'http://localhost:4000';
const TOKEN = 'a'.repeat(43);
const NEWCOMER = 'newcomer@example.com';
const CONNECTED = 'connected@example.com';
const USER_IDS: Readonly<Record<string, string>> = {
  [NEWCOMER]: 'user-newcomer',
  [CONNECTED]: 'user-connected',
};

type Handler = (request: Request) => Promise<Response>;

async function instance(withheld?: string): Promise<Handler> {
  const { buildAuthOptions } = await import('../../src/index');
  const { betterAuth } = await import('better-auth');
  return betterAuth(
    buildAuthOptions(
      {
        BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
        BETTER_AUTH_URL: ORIGIN,
        BETTER_AUTH_PASSKEY_RP_ID: 'localhost',
        BETTER_AUTH_PASSKEY_RP_NAME: 'Docket',
        BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
        GOOGLE_CLIENT_ID: 'google-client',
        GOOGLE_CLIENT_SECRET: 'google-secret',
        CONNECTORS_WITHHELD: withheld,
        APP_MODE: 'test',
      },
      {
        mailer: { send: async () => undefined },
        resolveDemoSignIn: async ({ email }) => USER_IDS[email] ?? null,
      },
    ),
  ).handler;
}

function post(handler: Handler, path: string, body: unknown, cookie = ''): Promise<Response> {
  return handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
      body: JSON.stringify(body),
    }),
  );
}

async function signIn(handler: Handler, email: string): Promise<string> {
  const response = await post(handler, '/sign-in/demo-link', {
    slug: 'review',
    email,
    token: TOKEN,
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

function link(handler: Handler, cookie: string, scopes: readonly string[]): Promise<Response> {
  return post(
    handler,
    '/link-social',
    { provider: 'google', callbackURL: '/settings', scopes },
    cookie,
  );
}

beforeAll(async () => {
  const { actor, db, hub, integration, organization, user } = await import('@docket/db');
  await migrate(db as never, {
    migrationsFolder: resolve(import.meta.dirname, '../../../db/drizzle'),
  });
  for (const [email, id] of Object.entries(USER_IDS)) {
    await db.insert(user).values({ id, email, emailVerified: true, name: 'Ada' });
    await db.insert(hub).values({ userId: id });
  }
  const [org] = await db
    .insert(organization)
    .values({ name: 'Example', slug: 'example' })
    .returning();
  if (!org) throw new Error('organization insert returned no row');
  const [owner] = await db
    .insert(actor)
    .values({
      organizationId: org.id,
      kind: 'human',
      displayName: 'Ada',
      userId: 'user-connected',
    })
    .returning();
  if (!owner) throw new Error('actor insert returned no row');
  await db.insert(integration).values({
    organizationId: org.id,
    provider: 'gmail',
    pattern: 'connector',
    status: 'error',
    createdBy: owner.id,
  });
});

describe('withheld connectors', () => {
  it('refuses Gmail and Drive scopes for a person with no such connection', async () => {
    const handler = await instance('gmail,drive');
    const cookie = await signIn(handler, NEWCOMER);
    for (const connector of ['gmail', 'drive'] as const) {
      const response = await link(handler, cookie, GOOGLE_CONNECTOR_SCOPES[connector]);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'connector_unavailable' });
    }
  });

  it('refuses a request that adds a withheld scope to an offered one', async () => {
    const handler = await instance('gmail,drive');
    const cookie = await signIn(handler, NEWCOMER);
    const response = await link(handler, cookie, [
      ...GOOGLE_CONNECTOR_SCOPES.calendar,
      ...GOOGLE_CONNECTOR_SCOPES.gmail,
    ]);
    expect(response.status).toBe(403);
  });

  it('still links Google for Calendar and Tasks', async () => {
    const handler = await instance('gmail,drive');
    const cookie = await signIn(handler, NEWCOMER);
    const response = await link(handler, cookie, [
      ...GOOGLE_CONNECTOR_SCOPES.calendar,
      ...GOOGLE_CONNECTOR_SCOPES.gtasks,
    ]);
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    expect(new URL(url).hostname).toBe('accounts.google.com');
  });

  it('lets an existing Gmail connection renew its access, but not add Drive', async () => {
    const handler = await instance('gmail,drive');
    const cookie = await signIn(handler, CONNECTED);
    expect((await link(handler, cookie, GOOGLE_CONNECTOR_SCOPES.gmail)).status).toBe(200);
    expect((await link(handler, cookie, GOOGLE_CONNECTOR_SCOPES.drive)).status).toBe(403);
  });

  it('refuses withheld scopes on sign-in, where no session proves a connection', async () => {
    const handler = await instance('gmail,drive');
    const body = { provider: 'google', callbackURL: '/' };
    const refused = await post(handler, '/sign-in/social', {
      ...body,
      scopes: GOOGLE_CONNECTOR_SCOPES.gmail,
    });
    expect(refused.status).toBe(403);
    expect((await post(handler, '/sign-in/social', body)).status).toBe(200);
  });

  it('links every connector when nothing is withheld', async () => {
    const handler = await instance();
    const cookie = await signIn(handler, NEWCOMER);
    expect((await link(handler, cookie, GOOGLE_CONNECTOR_SCOPES.gmail)).status).toBe(200);
  });
});
