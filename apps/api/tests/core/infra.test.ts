import { Hono } from 'hono';
import type { hc, InferRequestType, InferResponseType } from 'hono/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { z } from 'zod';
import ts from 'typescript';

import type { AdminAppType as SourceAdminAppType, AppType as SourceAppType } from '../../src/app';
import type { AppEnv } from '../../src/context';
import type * as HealthRouteModule from '../../src/routes/health';
import type { server as ApiServer } from '../../src/server';
import type {
  AdminAppType as RpcContractAdminAppType,
  AppType as RpcContractAppType,
} from '@docket/api/rpc-contract';
import { FractionalRank } from '@docket/work/work-view-contract';
import { TaskId } from '@docket/work/ids';
import type {
  OrganizationWorkViewDefaultBody as OrganizationWorkViewDefaultBodySchema,
  SavedViewCreate as SavedViewCreateSchema,
  SavedViewUpdate as SavedViewUpdateSchema,
  SavedWorkViewCreate as SavedWorkViewCreateSchema,
  SavedWorkViewUpdate as SavedWorkViewUpdateSchema,
} from '@docket/work/saved-view-contract';
import type {
  TaskViewDefinition as TaskViewDefinitionSchema,
  WorkViewFacetRequest as WorkViewFacetRequestSchema,
  WorkViewOrderRequest as WorkViewOrderRequestSchema,
  WorkViewQueryRequest as WorkViewQueryRequestSchema,
} from '@docket/work/work-view-contract';
import type { HubPreferences } from '@docket/planning/hub-preferences-contract';
import type {
  OrganizationWorkViewDefault,
  SavedWorkViewCreate,
  SavedWorkViewUpdate,
} from '@docket/work/saved-view-contract';
import type {
  ViewInstanceKey,
  WorkViewFacetResponse,
  WorkViewOrderResponse,
  WorkViewQueryResponse,
} from '@docket/work/work-view-contract';

/* eslint-disable @typescript-eslint/no-unused-vars -- Compiler-only package-export assertion. */
// @ts-expect-error The API package root is not exported.
import type * as ApiRootModule from '@docket/api';
/* eslint-enable @typescript-eslint/no-unused-vars */

const requireFromTest = createRequire(import.meta.url);
const apiRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const appsRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const compiledContractPath = `${apiRoot}/dist/rpc-contract.d.ts`;

/** Read the direct command lifecycle for one workspace package. */
function packageScripts(packageRoot: string): Record<string, string | undefined> {
  const manifest = JSON.parse(readFileSync(`${packageRoot}/package.json`, 'utf8')) as {
    scripts?: Record<string, string>;
  };
  return manifest.scripts ?? {};
}

/** Read a package's declared runtime dependencies. */
function packageDependencies(packageRoot: string): Record<string, string | undefined> {
  const manifest = JSON.parse(readFileSync(`${packageRoot}/package.json`, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  return manifest.dependencies ?? {};
}

/** Read one task's explicit dependency edges from a delivery application's Turbo config. */
function turboDependencies(packageRoot: string, task: string): readonly string[] {
  const configPath = `${packageRoot}/turbo.json`;
  const parsed = ts.parseConfigFileTextToJson(configPath, readFileSync(configPath, 'utf8'));
  if (parsed.error) {
    throw new Error(
      ts.formatDiagnostic(parsed.error, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => packageRoot,
        getNewLine: () => '\n',
      }),
    );
  }

  const config = parsed.config as {
    tasks?: Record<string, { dependsOn?: string[] }>;
  };
  return config.tasks?.[task]?.dependsOn ?? [];
}

/** Resolve the contract exactly as a delivery application's TypeScript project does. */
function resolveContractFromDeliveryApp(app: 'admin' | 'web'): string | undefined {
  const appRoot = `${appsRoot}/${app}`;
  const configPath = `${appRoot}/tsconfig.json`;
  const config = ts.readConfigFile(configPath, (path) => ts.sys.readFile(path));
  if (config.error) {
    throw new Error(
      ts.formatDiagnostic(config.error, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => appRoot,
        getNewLine: () => '\n',
      }),
    );
  }

  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    appRoot,
    undefined,
    configPath,
  );
  return ts.resolveModuleName(
    '@docket/api/rpc-contract',
    `${appRoot}/src/lib/api.ts`,
    parsed.options,
    ts.sys,
  ).resolvedModule?.resolvedFileName;
}

// Mock the node server `serve` so importing `server.ts` does not bind a real port,
// while the shared auth mock keeps the heavy ESM chain out of the test graph.
import { authHandler, fakeAsMetadata } from '../support/auth-mock';

const serve = vi.fn(() => ({ on: vi.fn() }));
vi.mock('@hono/node-server', () => ({ serve }));

describe('env + RPC transport contract', () => {
  it('env is the validated API env object', async () => {
    const { env } = await import('../../src/env');
    expect(env.APP_MODE).toBe('test');
  });

  it('publishes only the named RPC transport subpath', () => {
    let rootResolutionError: unknown;
    try {
      requireFromTest.resolve('@docket/api');
    } catch (error) {
      rootResolutionError = error;
    }

    expect(rootResolutionError).toMatchObject({ code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
    expect(requireFromTest.resolve('@docket/api/rpc-contract')).toMatch(/rpc-contract\.ts$/);
  });

  it('resolves the type contract from API declarations, not route source', () => {
    for (const app of ['admin', 'web'] as const) {
      expect(resolveContractFromDeliveryApp(app)).toBe(compiledContractPath);
    }
  });

  it('builds declarations before direct API and delivery-app workflows', () => {
    expect(turboDependencies(apiRoot, 'test')).toContain('build');
    expect(turboDependencies(apiRoot, 'test:coverage')).toContain('build');
    expect(turboDependencies(apiRoot, 'typecheck')).toContain('build');

    for (const app of ['admin', 'web']) {
      // `build` is ordered by the root config's `^build`, which reaches @docket/api because these
      // apps depend on it. The three tasks that consume the compiled declarations without
      // building the app name it explicitly.
      expect(packageDependencies(`${appsRoot}/${app}`)['@docket/api']).toBe('workspace:*');
      for (const workflow of ['dev', 'lint', 'typecheck']) {
        expect(turboDependencies(`${appsRoot}/${app}`, workflow)).toContain('@docket/api#build');
      }
    }
  });

  /**
   * The ordering above must come from the task graph alone.
   *
   * @remarks
   * These workflows were previously ordered *twice*: by the Turbo edges asserted above and by npm
   * `pre*` lifecycle hooks that shelled out to `pnpm --filter @docket/api build`. The hook ran
   * outside the graph, so Turbo neither hashed nor deduplicated it, and two unordered `tsc`
   * processes emitted the same `dist/*.d.ts` concurrently. `prelint` was worse still: `lint` had
   * no Turbo edge at all, so its cache key referenced nothing the hook kept rewriting underneath
   * it, and Turbo could replay a cached PASS against declarations that had since changed.
   */
  it('orders those workflows through the task graph alone, never a lifecycle hook', () => {
    for (const packageRoot of [apiRoot, `${appsRoot}/admin`, `${appsRoot}/web`]) {
      const hooks = Object.keys(packageScripts(packageRoot)).filter((name) =>
        /^pre(build|dev|lint|typecheck|test)/u.test(name),
      );
      expect(hooks).toEqual([]);
    }
  });

  it('exposes API-owned RPC types through a side-effect-free named subpath', async () => {
    // Compared by identity rather than structurally. `toEqualTypeOf` walks both `AppType`s, and
    // the router surface has grown large enough that doing so exceeds the compiler's
    // instantiation budget — `tsc` reported TS2589 and then gave up, which fails the gate without
    // saying anything about the contract. Deferring the comparison into a conditional signature
    // resolves to a plain boolean without instantiating either structure, and is the stricter
    // check: it holds only if the two are the same type, not merely mutually assignable.
    expectTypeOf<Identical<RpcContractAppType, SourceAppType>>().toEqualTypeOf<true>();
    expectTypeOf<Identical<RpcContractAdminAppType, SourceAdminAppType>>().toEqualTypeOf<true>();

    expect(Object.keys(await import('@docket/api/rpc-contract'))).toEqual([]);
  });

  it('publishes work-view, saved-view v2, and personal view-state declarations', () => {
    type RpcClient = ReturnType<typeof hc<RpcContractAppType>>;
    type OrgClient = RpcClient['v1']['orgs'][':orgId'];
    type WorkViews = OrgClient['work-views'];
    const taskDefinition = {
      version: 2,
      target: 'task',
      filter: null,
      arrangement: { groupBy: null, subGroupBy: null, orderBy: [] },
      presentation: {
        layout: 'list',
        properties: [],
        density: 'comfortable',
        showEmptyGroups: false,
      },
    } as const satisfies z.input<typeof TaskViewDefinitionSchema>;
    type QueryJson = InferRequestType<WorkViews['query']['$post']>['json'];
    type QueryWire = z.input<typeof WorkViewQueryRequestSchema>;

    expectTypeOf<QueryJson>().toExtend<QueryWire>();
    expectTypeOf<QueryWire>().toExtend<QueryJson>();
    type MinimalTaskQuery = Pick<Extract<QueryWire, { target: 'task' }>, 'target' | 'definition'>;
    expectTypeOf<MinimalTaskQuery>().toExtend<QueryJson>();
    expectTypeOf({ target: 'task', definition: taskDefinition } as const).toExtend<QueryJson>();
    expectTypeOf<
      InferResponseType<WorkViews['query']['$post'], 200>
    >().toEqualTypeOf<WorkViewQueryResponse>();
    type FacetJson = InferRequestType<WorkViews['facets']['$post']>['json'];
    type FacetWire = z.input<typeof WorkViewFacetRequestSchema>;
    expectTypeOf<FacetJson>().toExtend<FacetWire>();
    expectTypeOf<FacetWire>().toExtend<FacetJson>();
    type MinimalTaskFacet = Pick<
      Extract<FacetWire, { target: 'task' }>,
      'target' | 'fields' | 'definition'
    >;
    expectTypeOf<MinimalTaskFacet>().toExtend<FacetJson>();
    expectTypeOf({
      target: 'task',
      fields: ['status'],
      definition: taskDefinition,
    } as const).toExtend<FacetJson>();
    expectTypeOf<
      InferResponseType<WorkViews['facets']['$post'], 200>
    >().toEqualTypeOf<WorkViewFacetResponse>();
    type OrderJson = InferRequestType<WorkViews['order']['$patch']>['json'];
    type OrderWire = z.input<typeof WorkViewOrderRequestSchema>;
    expectTypeOf<OrderJson>().toExtend<OrderWire>();
    expectTypeOf<OrderWire>().toExtend<OrderJson>();
    expectTypeOf({
      target: 'task',
      itemId: TaskId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAV'),
      groupField: null,
      groupValue: null,
      beforeId: null,
      afterId: null,
    } as const).toExtend<OrderJson>();
    expectTypeOf<
      InferResponseType<WorkViews['order']['$patch'], 200>
    >().toEqualTypeOf<WorkViewOrderResponse>();
    expectTypeOf<
      InferResponseType<WorkViews['defaults'][':target']['$get'], 200>
    >().toEqualTypeOf<OrganizationWorkViewDefault>();
    type DefaultJson = InferRequestType<WorkViews['defaults'][':target']['$patch']>['json'];
    type DefaultWire = z.input<typeof OrganizationWorkViewDefaultBodySchema>;
    expectTypeOf<DefaultJson>().toExtend<DefaultWire>();
    expectTypeOf<DefaultWire>().toExtend<DefaultJson>();

    type SavedCreateJson = InferRequestType<OrgClient['saved-views']['$post']>['json'];
    type SavedUpdateJson = InferRequestType<OrgClient['saved-views'][':id']['$patch']>['json'];
    type SavedCreateWire =
      z.input<typeof SavedWorkViewCreateSchema> | z.input<typeof SavedViewCreateSchema>;
    type SavedUpdateWire =
      z.input<typeof SavedWorkViewUpdateSchema> | z.input<typeof SavedViewUpdateSchema>;
    expectTypeOf<SavedCreateJson>().toExtend<SavedCreateWire>();
    expectTypeOf<SavedCreateWire>().toExtend<SavedCreateJson>();
    expectTypeOf<SavedUpdateJson>().toExtend<SavedUpdateWire>();
    expectTypeOf<SavedUpdateWire>().toExtend<SavedUpdateJson>();
    type MinimalTaskSavedCreate = Pick<
      Extract<SavedCreateWire, { target: 'task' }>,
      'target' | 'name' | 'position' | 'context' | 'definition'
    >;
    expectTypeOf<MinimalTaskSavedCreate>().toExtend<SavedCreateJson>();
    expectTypeOf({
      target: 'task',
      name: 'Contract view',
      position: FractionalRank.parse('a0'),
      context: { kind: 'organization' },
      definition: taskDefinition,
    } as const).toExtend<SavedCreateJson>();
    expectTypeOf<SavedWorkViewCreate>().toExtend<z.output<typeof SavedWorkViewCreateSchema>>();
    expectTypeOf<SavedWorkViewUpdate>().toExtend<z.output<typeof SavedWorkViewUpdateSchema>>();

    type HubPreferencesResponse = InferResponseType<
      RpcClient['v1']['hub']['preferences']['$get'],
      200
    >;
    type HubPreferencesPatch = InferRequestType<
      RpcClient['v1']['hub']['preferences']['$patch']
    >['json'];
    expectTypeOf<HubPreferencesResponse>().toEqualTypeOf<HubPreferences>();
    type PersonalViewState = NonNullable<HubPreferencesResponse['viewState']>[number];
    expectTypeOf<PersonalViewState['instanceKey']>().toEqualTypeOf<ViewInstanceKey>();
    expectTypeOf<PersonalViewState['target']>().toEqualTypeOf<
      'task' | 'project' | 'program' | 'initiative'
    >();
    expectTypeOf<HubPreferencesPatch>().toEqualTypeOf<HubPreferences>();
  });
});

/**
 * Whether two types are the same type, decided without instantiating either.
 *
 * @remarks
 * The two conditional signatures are only mutually assignable when `A` and `B` are identical, and
 * TypeScript defers both rather than expanding them — so this answers the question a structural
 * comparison of two large Hono `AppType`s cannot answer without running out of depth.
 */
type Identical<A, B> =
  // Each `T` appearing once is the mechanism, not an oversight: the comparison works precisely
  // because both signatures stay generic and unresolved, which is what defers the instantiation.
  /* eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- see above */
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('app.ts route composition', () => {
  it('mounts the /v1 base path and the orgs/notifications/daily-plan/hub routers', async () => {
    const { app } = await import('../../src/app');
    const { onError } = await import('../../src/error');
    app.onError(onError);
    // The orgs list route requires a session; without one it 401s (proves the mount).
    const res = await app.request('/v1/orgs');
    expect(res.status).toBe(401);
  });

  it('rejects oversized object commands before authentication and idempotency', async () => {
    const { app } = await import('../../src/app');
    const { onError } = await import('../../src/error');
    app.onError(onError);
    const response = await app.request('/v1/orgs/01ARZ3NDEKTSV4RRFFQ69G5FAV/object-commands', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': 'oversized-production-command',
      },
      body: JSON.stringify({ padding: 'x'.repeat(4 * 1024 * 1024) }),
    });
    expect(response.status).toBe(413);
  });
});

describe('openapi', () => {
  it('registerOpenapi serves a valid generated 3.1 document at /v1/openapi.json', async () => {
    const { registerOpenapi } = await import('../../src/openapi');
    const { app, adminApp } = await import('../../src/app');
    const server = new Hono();
    registerOpenapi(server as never, app, adminApp);

    const res = await server.request('/v1/openapi.json');
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      info: { title: string };
      externalDocs: { url: string };
      components: {
        securitySchemes: {
          sessionCookie: { type: string; in: string };
          restOAuth: { type: string };
          shareToken: { type: string; in: string };
        };
      };
      paths: Record<string, Record<string, { security: Record<string, string[]>[] }>>;
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Docket API');
    expect(doc.externalDocs.url).toMatch(/\/docs\/developers\/api-versions$/);
    expect(doc.components.securitySchemes).toMatchObject({
      sessionCookie: { type: 'apiKey', in: 'cookie' },
      restOAuth: { type: 'oauth2' },
      shareToken: { type: 'apiKey', in: 'header' },
    });
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=300, stale-while-revalidate=86400',
    );
    // Paths are generated from the route annotations — the validator-bearing routes appear,
    // and every documented path is prefixed by the app's `/v1` basePath.
    expect(typeof doc.paths).toBe('object');
    for (const path of Object.keys(doc.paths)) expect(path.startsWith('/v1/')).toBe(true);

    // Every operation the access policy opens to OAuth says so in the published document.
    const { REST_OPERATION_ACCESS } = await import('../../src/auth/rest-access-policy');
    const unpublished = [...REST_OPERATION_ACCESS].filter(([key, access]) => {
      const [method = '', path = ''] = key.split(' ');
      const operation = doc.paths[path.replace(/:([^/]+)/gu, '{$1}')]?.[method.toLowerCase()];
      return (
        method !== 'HEAD' &&
        access.kind === 'session-or-oauth' &&
        !operation?.security.some((requirement) => 'restOAuth' in requirement)
      );
    });
    expect(unpublished.map(([key]) => key)).toEqual([]);
  });

  it('registerOpenapi serves the owned Scalar reference and local assets', async () => {
    const { registerOpenapi } = await import('../../src/openapi');
    const { app, adminApp } = await import('../../src/app');
    const server = new Hono();
    registerOpenapi(server as never, app, adminApp);
    const docs = await server.request('/v1/docs');
    expect(docs.status).toBe(200);
    expect(docs.headers.get('cache-control')).toBe(
      'public, max-age=60, must-revalidate, stale-while-revalidate=300',
    );
    expect(docs.headers.get('content-security-policy')).toContain("script-src 'self'");
    const html = await docs.text();
    expect(html).toContain('Docket API Reference');
    expect(html).toContain('API 0.1.0');
    expect(html).toContain('Loading API reference');
    expect(html).toContain('/v1/docs/assets/scalar-api-reference-1.68.0.js');
    expect(html).toContain('/v1/docs/assets/ibm-plex-sans-latin-wght-normal-5.3.0.woff2');
    expect(html).not.toContain('cdn.jsdelivr.net');

    const scalar = await server.request('/v1/docs/assets/scalar-api-reference-1.68.0.js');
    expect(scalar.status).toBe(200);
    expect(scalar.headers.get('content-type')).toContain('javascript');
    expect(scalar.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const font = await server.request(
      '/v1/docs/assets/ibm-plex-sans-latin-wght-normal-5.3.0.woff2',
    );
    expect(font.status).toBe(200);
    expect(font.headers.get('content-type')).toBe('font/woff2');
    expect(font.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const loaderPath = /\/v1\/docs\/assets\/reference\.[a-z0-9]+\.js/.exec(html)?.[0];
    if (loaderPath === undefined) throw new Error('Reference loader path is missing');
    const loader = await server.request(loaderPath);
    expect(loader.status).toBe(200);
    const loaderSource = await loader.text();
    expect(loaderSource).toContain('Docket-Version');
    expect(loaderSource).toContain('customFetch');
    expect(loaderSource).toContain('reference-error');
  });
});

describe('container', () => {
  it('getContainer builds + memoizes the boundary container', async () => {
    const { getContainer } = await import('../../src/container');
    const a = getContainer();
    const b = getContainer();
    expect(a).toBe(b);
    expect(a.billing).toBeDefined();
  });

  it('constructs only the production service that a caller accesses', async () => {
    const { buildAppContainer } = await import('../../src/container');
    const container = buildAppContainer({
      APP_MODE: 'production',
      RESEND_API_KEY: 're_test_key',
      MAIL_FROM: 'Docket <noreply@example.com>',
    });

    expect(container.mailer).toBe(container.mailer);
    expect(() => container.billing).toThrow('STRIPE_SECRET_KEY');
    expect(() => container.blob).toThrow('GCS_BLOB_BUCKET');
  });
});

describe('session middleware', () => {
  it('resolves the session into c.var.session', async () => {
    const { sessionMiddleware } = await import('../../src/auth/session-middleware');
    const app = new Hono<AppEnv>();
    app.use('*', sessionMiddleware);
    app.get('/', (c) =>
      c.json({
        hasSession: c.get('session') !== null,
      }),
    );
    const res = await app.request('/');
    expect(res.status).toBe(200);
    // The mocked getSession returns null, so the session var is set to null.
    expect(await res.json()).toEqual({ hasSession: false });
  });
});

describe('server boot', () => {
  let server: typeof ApiServer;
  let log: ReturnType<typeof vi.spyOn>;
  beforeAll(async () => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    // `env` is captured once at first import, not read live — a sibling test file importing
    // `../../src/server` (and therefore `../env`) before this `beforeAll` runs would otherwise
    // freeze WEB_URL as whatever it was at THAT import, this stub notwithstanding. Force a
    // fresh module registry so this describe block's own env stub is what actually lands.
    vi.resetModules();
    vi.stubEnv('WEB_URL', 'https://docket.test');
    // This block verifies that the root server mounts the health router. The router's healthy and
    // degraded dependency behavior has dedicated tests; relying on the shared file-backed PGlite
    // instance here made the 2-second production probe race unrelated CPU-heavy test workers.
    vi.doMock('../../src/routes/health', async () => {
      const actual = await vi.importActual<typeof HealthRouteModule>('../../src/routes/health');
      return {
        ...actual,
        healthRoutes: actual.createHealthRoutes(() => Promise.resolve('ok')),
      };
    });
    server = (await import('../../src/server')).server;
  });

  afterAll(() => {
    log.mockRestore();
    vi.doUnmock('../../src/routes/health');
  });

  it('calls serve() at import (mocked) and exposes /v1/health', async () => {
    expect(serve).toHaveBeenCalledTimes(1);
    const res = await server.request('/v1/health');
    expect(res.status).toBe(200);
    // The probe reports what it actually checked, so a caller can tell "the API is down" from
    // "the API is up but its database is not".
    expect(await res.json()).toEqual({ status: 'ok', dependencies: { database: 'ok' } });
  });

  it('serves the openapi spec and routes the auth + mcp + cron + webhook edges', async () => {
    expect((await server.request('/v1/openapi.json')).status).toBe(200);
    // The auth mount returns the (mocked) handler response.
    const auth = await server.request('/api/auth/anything', { method: 'GET' });
    expect(auth.status).toBe(200);
  });

  it('serves /favicon.ico to an anonymous caller, through the global middleware', async () => {
    // The point of the icon routes is that a client drawing a connector card fetches this before it
    // has a token. Asserting it on the sub-app alone would not notice a middleware that gated it.
    const res = await server.request('/favicon.ico');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/x-icon');
  });

  it('mounts AS metadata at the RFC 8414 path-aware location, not only the bare root', async () => {
    // Regression coverage for a production incident: the official MCP SDK's
    // discoverAuthorizationServerMetadata (and therefore Claude Desktop / claude.ai / any
    // spec-compliant client) inserts the well-known segment BEFORE the issuer's path
    // (`/api/auth`) — it never probes the bare root when the issuer has a path component. That
    // location 404d in production, so no compliant client could ever learn the real
    // registration_endpoint and DCR failed before it ever reached `/oauth2/register`.
    // A fresh Response per call: the two requests below each consume a body via `.json()`, and
    // a Response's body stream can only be read once — `mockResolvedValue` would hand the
    // second call an already-consumed instance.
    authHandler.mockImplementation(
      async () => new Response(JSON.stringify(fakeAsMetadata('https://docket.test'))),
    );
    const bare = await server.request('/.well-known/oauth-authorization-server');
    const pathAware = await server.request('/.well-known/oauth-authorization-server/api/auth');
    expect(bare.status).toBe(200);
    expect(pathAware.status).toBe(200);
    const bareBody = (await bare.json()) as Record<string, unknown>;
    const pathAwareBody = (await pathAware.json()) as Record<string, unknown>;
    expect(bareBody).toEqual(pathAwareBody);
    // Regression coverage for the follow-up incident: authorization_endpoint must be the web
    // origin (the caller's session cookie is only ever valid on its same-origin /api/auth
    // rewrite), while every other endpoint stays on the API origin exactly as Better Auth
    // generated it.
    expect(bareBody['authorization_endpoint']).toBe(
      'https://docket.test/api/auth/oauth2/authorize',
    );
    expect(bareBody['registration_endpoint']).toBe('https://docket.test/api/auth/oauth2/register');
    authHandler.mockReset();
    authHandler.mockResolvedValue(new Response('ok'));
  });
});

describe('server CORS trusted-origins parsing', () => {
  it('parses a comma-separated BETTER_AUTH_TRUSTED_ORIGINS list', async () => {
    // Re-import in a fresh module registry with the env set so the split branch runs.
    vi.resetModules();
    vi.stubEnv('BETTER_AUTH_TRUSTED_ORIGINS', 'https://a.com, https://b.com ,');
    const freshServe = vi.fn(() => ({ on: vi.fn() }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.doMock('@hono/node-server', () => ({ serve: freshServe }));
    try {
      const { server: fresh } = await import('../../src/server');
      const response = await fresh.request('/v1/openapi.json', {
        headers: { Origin: 'https://b.com' },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('https://b.com');
    } finally {
      log.mockRestore();
      vi.doUnmock('@hono/node-server');
    }
  });
});
