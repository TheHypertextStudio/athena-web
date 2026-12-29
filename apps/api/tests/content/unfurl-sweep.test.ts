import { eq } from 'drizzle-orm';
import {
  ConnectorError,
  MockUnfurler,
  type ExternalResource,
  type ResourceSearch,
  type Unfurler,
} from '@docket/integrations';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type { ConnectorGateway } from '../../src/content/connector-gateway';
import { sweepResourceUnfurls } from '../../src/content/unfurl-sweep';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

let schema: typeof DbModule;
let db: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

interface PendingResourceSeed {
  readonly provider?: 'web' | 'google_drive' | 'notion';
  readonly createdBy?: string | null;
  readonly externalId?: string | null;
  readonly unfurlAttempts?: number;
}

async function seedPending(
  orgId: string,
  canonicalUrl: string,
  options: PendingResourceSeed | 'web' | 'google_drive' = 'web',
): Promise<string> {
  const normalized = typeof options === 'string' ? { provider: options } : options;
  const provider = normalized.provider ?? 'web';
  const row = one(
    await db
      .insert(schema.externalResource)
      .values({
        organizationId: orgId,
        createdBy: normalized.createdBy ?? null,
        provider,
        canonicalKey: `${provider}:${normalized.externalId ?? canonicalUrl}`,
        canonicalUrl,
        externalId: normalized.externalId ?? null,
        resourceType: 'unknown',
        unfurlAttempts: normalized.unfurlAttempts ?? 0,
        // Explicit rather than defaulted: the column defaults to the database's own `now()`, which
        // is later than the fixed clock these tests sweep with, so a defaulted row would never be
        // due and every assertion would vacuously see zero claims.
        unfurlAfter: new Date('2026-01-01T00:00:00Z'),
      })
      .returning({ id: schema.externalResource.id }),
  );
  return row.id;
}

async function seedConnectedIntegration(
  orgId: string,
  createdBy: string,
  provider: 'drive' | 'notion',
): Promise<string> {
  const row = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        createdBy,
        provider,
        pattern: 'connector',
        roles: ['context'],
        status: 'connected',
        connection: {},
      })
      .returning({ id: schema.integration.id }),
  );
  return row.id;
}

async function seedSecondActor(orgId: string): Promise<string> {
  const user = one(
    await db
      .insert(schema.user)
      .values({
        email: `second-${Math.random().toString(36).slice(2, 10)}@example.com`,
        name: 'Second Actor',
      })
      .returning({ id: schema.user.id }),
  );
  const actor = one(
    await db
      .insert(schema.actor)
      .values({
        organizationId: orgId,
        userId: user.id,
        kind: 'human',
        displayName: 'Second Actor',
        status: 'active',
      })
      .returning({ id: schema.actor.id }),
  );
  return actor.id;
}

function searchReturning(resource: ExternalResource | undefined): ResourceSearch {
  return {
    searchResources: () => Promise.resolve({ resources: [], truncated: false }),
    resolveResource: () => Promise.resolve(resource),
  };
}

function searchThrowing(error: unknown): ResourceSearch {
  return {
    searchResources: () => Promise.resolve({ resources: [], truncated: false }),
    resolveResource: () =>
      Promise.reject(error instanceof Error ? error : new Error(String(error))),
  };
}

function gatewayWith(search: ResourceSearch): ConnectorGateway {
  return {
    openResourceSearch: () => Promise.resolve({ ok: true, search }),
  };
}

async function load(id: string) {
  return one(
    await db.select().from(schema.externalResource).where(eq(schema.externalResource.id, id)),
  );
}

/** An unfurler that always fails, for exercising the retry and give-up paths. */
const alwaysFails: Unfurler = {
  unfurl: () => Promise.resolve({ status: 'failed', reason: 'http_503' }),
};

/** An unfurler that refuses the URL outright. */
const unsupported: Unfurler = {
  unfurl: () => Promise.resolve({ status: 'unsupported' }),
};

describe('sweepResourceUnfurls', () => {
  it('resolves a pending web resource and stamps its freshness window', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const id = await seedPending(orgId, 'https://example.com/handbook/onboarding');

    const now = new Date('2026-08-04T12:00:00Z');
    // PGlite accepts raw Date parameters that the production postgres-js boundary rejects.
    schema.setDatabaseQueryObserver((_query, params) => {
      expect(params.some((value) => value instanceof Date)).toBe(false);
    });
    let result;
    try {
      result = await sweepResourceUnfurls(new MockUnfurler(), now);
    } finally {
      schema.setDatabaseQueryObserver(undefined);
    }
    expect(result.resolved).toBeGreaterThanOrEqual(1);

    const row = await load(id);
    expect(row.unfurlStatus).toBe('ok');
    expect(row.title).toBe('onboarding (example.com)');
    expect(row.siteName).toBe('example.com');
    expect(row.fetchedAt).toEqual(now);
    expect(row.staleAfter?.getTime()).toBe(now.getTime() + 24 * 60 * 60 * 1000);
    // The lease must be surrendered, or the row is stuck until it expires.
    expect(row.unfurlLeaseToken).toBeNull();
  });

  it('never fetches a provider-owned URL over plain HTTP', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const id = await seedPending(
      orgId,
      'https://docs.google.com/document/d/sweepDoc/edit',
      'google_drive',
    );

    const exploding: Unfurler = {
      unfurl: () => {
        throw new Error('a provider URL must not reach the generic unfurler');
      },
    };
    await sweepResourceUnfurls(exploding, new Date('2026-08-04T12:00:00Z'));

    const row = await load(id);
    expect(row.unfurlStatus).toBe('requires_connection');
    // Critically, no fabricated title. A blind fetch here would have stored "Sign in - Google".
    expect(row.title).toBeNull();
  });

  it('leaves a failed row pending with backoff so it retries later', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const now = new Date('2026-08-04T12:00:00Z');
    const id = await seedPending(orgId, 'https://flaky.example.com/one');

    await sweepResourceUnfurls(alwaysFails, now);

    const row = await load(id);
    expect(row.unfurlStatus).toBe('pending');
    expect(row.unfurlAttempts).toBe(1);
    expect(row.unfurlError).toBe('http_503');
    expect(row.unfurlAfter.getTime()).toBeGreaterThan(now.getTime());
  });

  it('gives up on a URL it will never be able to parse', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const id = await seedPending(orgId, 'https://example.com/binary-thing');

    await sweepResourceUnfurls(unsupported, new Date('2026-08-04T12:00:00Z'));

    expect((await load(id)).unfurlStatus).toBe('unsupported');
  });

  it('does not re-claim a row it already resolved', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    await seedPending(orgId, 'https://example.com/claim-once');

    const first = await sweepResourceUnfurls(new MockUnfurler(), new Date('2026-08-04T12:00:00Z'));
    const second = await sweepResourceUnfurls(new MockUnfurler(), new Date('2026-08-04T12:00:05Z'));

    expect(first.claimed).toBeGreaterThanOrEqual(1);
    expect(second.claimed).toBeLessThan(first.claimed + 1);
  });

  it('resolves credentialed google_drive and notion rows through ConnectorGateway without HTTP unfurler', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const driveIntegrationId = await seedConnectedIntegration(orgId, humanActorId, 'drive');
    const notionIntegrationId = await seedConnectedIntegration(orgId, humanActorId, 'notion');
    const driveId = await seedPending(orgId, 'https://docs.google.com/document/d/credDoc1/edit', {
      provider: 'google_drive',
      createdBy: humanActorId,
      externalId: 'credDoc1',
    });
    const notionId = await seedPending(orgId, 'https://www.notion.so/team/Spec-1234567890', {
      provider: 'notion',
      createdBy: humanActorId,
      externalId: 'notion-page-1',
    });

    const exploding: Unfurler = {
      unfurl: () => {
        throw new Error('credentialed URL must never reach plain HTTP unfurler');
      },
    };
    const gateway: ConnectorGateway = {
      openResourceSearch: (actorId, provider) => {
        expect(actorId).toBe(humanActorId);
        if (provider === 'drive') {
          return Promise.resolve({
            ok: true,
            search: searchReturning({
              provider: 'google_drive',
              externalId: 'credDoc1',
              resourceType: 'document',
              title: 'Q4 Launch Spec',
              url: 'https://docs.google.com/document/d/credDoc1/edit',
              mimeType: 'application/vnd.google-apps.document',
              ownerLabel: 'Willie',
              iconUrl: 'https://drive-thirdparty.googleusercontent.com/16/type/doc',
              modifiedAt: '2026-08-01T10:00:00.000Z',
            }),
          });
        }
        return Promise.resolve({
          ok: true,
          search: searchReturning({
            provider: 'notion',
            externalId: 'notion-page-1',
            resourceType: 'document',
            title: 'Architecture Handbook',
            url: 'https://www.notion.so/team/Spec-1234567890',
            ownerLabel: 'Product Team',
            modifiedAt: '2026-08-02T12:00:00.000Z',
          }),
        });
      },
    };

    const now = new Date('2026-08-04T12:00:00Z');
    const result = await sweepResourceUnfurls(exploding, now, gateway);
    expect(result.resolved).toBeGreaterThanOrEqual(2);

    const driveRow = await load(driveId);
    expect(driveRow.unfurlStatus).toBe('ok');
    expect(driveRow.sourceIntegrationId).toBe(driveIntegrationId);
    expect(driveRow.title).toBe('Q4 Launch Spec');
    expect(driveRow.mimeType).toBe('application/vnd.google-apps.document');
    expect(driveRow.ownerLabel).toBe('Willie');
    expect(driveRow.resourceType).toBe('document');
    expect(driveRow.externalUpdatedAt?.toISOString()).toBe('2026-08-01T10:00:00.000Z');

    const notionRow = await load(notionId);
    expect(notionRow.unfurlStatus).toBe('ok');
    expect(notionRow.sourceIntegrationId).toBe(notionIntegrationId);
    expect(notionRow.title).toBe('Architecture Handbook');
    expect(notionRow.ownerLabel).toBe('Product Team');
  });

  it('never borrows another org member personal OAuth connection', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const otherActorId = await seedSecondActor(orgId);
    await seedConnectedIntegration(orgId, otherActorId, 'drive');
    const id = await seedPending(orgId, 'https://docs.google.com/document/d/privateDoc/edit', {
      provider: 'google_drive',
      createdBy: humanActorId,
      externalId: 'privateDoc',
    });

    const openSpy = vi.fn<ConnectorGateway['openResourceSearch']>(() =>
      Promise.reject(new Error('must not open another actor connection')),
    );
    await sweepResourceUnfurls(new MockUnfurler(), new Date('2026-08-04T12:00:00Z'), {
      openResourceSearch: openSpy,
    });

    expect(openSpy).not.toHaveBeenCalled();
    expect((await load(id)).unfurlStatus).toBe('requires_connection');
  });

  it('marks inaccessible credentialed resources forbidden on undefined or 403', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    await seedConnectedIntegration(orgId, humanActorId, 'drive');
    const missingId = await seedPending(
      orgId,
      'https://docs.google.com/document/d/missingDoc/edit',
      { provider: 'google_drive', createdBy: humanActorId, externalId: 'missingDoc' },
    );
    const deniedId = await seedPending(orgId, 'https://docs.google.com/document/d/deniedDoc/edit', {
      provider: 'google_drive',
      createdBy: humanActorId,
      externalId: 'deniedDoc',
    });

    await sweepResourceUnfurls(
      new MockUnfurler(),
      new Date('2026-08-04T12:00:00Z'),
      gatewayWith(searchReturning(undefined)),
    );
    expect((await load(missingId)).unfurlStatus).toBe('forbidden');

    await sweepResourceUnfurls(
      new MockUnfurler(),
      new Date('2026-08-04T12:00:00Z'),
      gatewayWith(
        searchThrowing(
          new ConnectorError('denied', { provider: 'drive', kind: 'provider', status: 403 }),
        ),
      ),
    );
    expect((await load(deniedId)).unfurlStatus).toBe('forbidden');
  });

  it('marks 401 auth errors requires_connection and retries rate limits until exhausted', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    await seedConnectedIntegration(orgId, humanActorId, 'drive');
    const authId = await seedPending(orgId, 'https://docs.google.com/document/d/authDoc/edit', {
      provider: 'google_drive',
      createdBy: humanActorId,
      externalId: 'authDoc',
    });
    const now = new Date('2026-08-04T12:00:00Z');
    await sweepResourceUnfurls(
      new MockUnfurler(),
      now,
      gatewayWith(
        searchThrowing(
          new ConnectorError('expired', { provider: 'drive', kind: 'auth', status: 401 }),
        ),
      ),
    );
    expect((await load(authId)).unfurlStatus).toBe('requires_connection');

    const retryId = await seedPending(orgId, 'https://docs.google.com/document/d/retryDoc/edit', {
      provider: 'google_drive',
      createdBy: humanActorId,
      externalId: 'retryDoc',
      unfurlAttempts: 0,
    });
    const rateLimited = gatewayWith(
      searchThrowing(
        new ConnectorError('throttled', { provider: 'drive', kind: 'rate_limit', status: 429 }),
      ),
    );
    await sweepResourceUnfurls(new MockUnfurler(), now, rateLimited);
    const firstRetry = await load(retryId);
    expect(firstRetry.unfurlStatus).toBe('pending');
    expect(firstRetry.unfurlAfter.getTime()).toBeGreaterThan(now.getTime());

    await db
      .update(schema.externalResource)
      .set({ unfurlAttempts: 4, unfurlAfter: new Date('2026-01-01T00:00:00Z') })
      .where(eq(schema.externalResource.id, retryId));
    await sweepResourceUnfurls(new MockUnfurler(), now, rateLimited);
    expect((await load(retryId)).unfurlStatus).toBe('failed');
  });
});
