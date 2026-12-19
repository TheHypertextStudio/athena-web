/**
 * The disposable stack Playwright starts for itself when a CI run names no `APP_URL`.
 *
 * @remarks
 * The shared Studio pipeline runs `playwright test` in `apps/web` with `CI` set and nothing else:
 * no database service, no running servers, and no origin to drive. In that case the config starts
 * the API and a production build of the web app through Playwright's `webServer`, on explicit HTTP
 * ports from `@docket/dev-topology`, against a fresh embedded PGlite database in `.data/acceptance`.
 * `e2e/tools/acceptance-stack.sh` builds and starts each server. Whenever `APP_URL` is set (a
 * developer's dev stack, `scripts/run-release-acceptance.sh`, the GitHub workflows) the suite drives
 * that origin and this module returns `undefined`.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { DEV_DOMAIN, explicitPortTopology } from '@docket/dev-topology';

/**
 * Carries the chosen stack from the Playwright runner to its worker processes.
 *
 * @remarks
 * Workers load this config again, inherit the runner's environment, and must reach the same
 * stack. Without the marker each worker would see `APP_URL` (published below) and stop treating
 * the run as self-hosted, which changes the spec selection under it.
 */
const STACK_MARKER = 'DOCKET_ACCEPTANCE_STACK';

/** The run's PGlite data directory, relative to the repository root as `@docket/db` resolves it. */
const ACCEPTANCE_DATABASE = '.data/acceptance';

/** The origins, ports and database one self-hosted acceptance run uses. */
export interface AcceptanceStack {
  readonly webOrigin: string;
  readonly apiOrigin: string;
  /** The environment both servers start with, layered over the repository's `.env.local`. */
  readonly serverEnv: Readonly<Record<string, string>>;
}

/**
 * Find two adjacent free loopback ports, so the topology's web and API ports are both open.
 *
 * @remarks
 * Playwright loads its config synchronously, and a port probe needs the event loop, so the probe
 * runs in a short child process.
 */
function freePortPair(): number {
  const probe = `
    const net = require('node:net');
    const open = (port) => new Promise((done) => {
      const server = net.createServer().once('error', () => done(false));
      server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
    });
    (async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const base = 20000 + Math.floor(Math.random() * 20000);
        if ((await open(base)) && (await open(base + 1))) return console.log(base);
      }
      process.exit(1);
    })();`;
  return Number(execFileSync(process.execPath, ['-e', probe], { encoding: 'utf8' }).trim());
}

/** Build a new stack and publish its origins to this process for the specs to read. */
function createStack(): AcceptanceStack {
  const root = join(import.meta.dirname, '../../..');
  // The primary-checkout identity keeps the canonical unprefixed hosts; the probed base keeps
  // concurrent runs on one machine apart.
  const topology = explicitPortTopology(
    { root, gitDir: root, gitCommonDir: root, branch: 'main' },
    freePortPair(),
  );
  // A fixed path, which the API launcher empties first, keeps one database per checkout on disk
  // however many runs a long-lived runner makes. The dev database at `.data/docket` is untouched.
  const databaseUrl = `pglite://${ACCEPTANCE_DATABASE}`;
  const serverEnv: Record<string, string> = {
    ...topology.env,
    // Test mode keeps the sign-up code echo and the mock providers, and does not start the local
    // background scheduler inside a bounded release check.
    APP_MODE: 'test',
    // Test mode forbids the shared local OAuth relay cookie. An empty value keeps dotenv from
    // filling it from `.env.local`, and the web app proxies auth so a host-only cookie suffices.
    BETTER_AUTH_COOKIE_DOMAIN: '',
    BETTER_AUTH_TRUSTED_ORIGINS: topology.appUrl,
    BETTER_AUTH_PASSKEY_RP_NAME: 'Docket',
    BETTER_AUTH_SECRET: 'release-acceptance-secret-release-acceptance-secret',
    CRON_SECRET: 'release-acceptance-cron-secret',
    PASSKEY_RP_ID: DEV_DOMAIN,
    DATABASE_URL: databaseUrl,
    DATABASE_URL_UNPOOLED: databaseUrl,
    DOCS_MINTLIFY_ORIGIN: 'https://docket.mintlify.dev',
    AGENT_MAX_TURNS: '8',
    ADMIN_GOOGLE_SSO_ENABLED: 'false',
    ATHENA_ASYNC_RUNNER_ENABLED: 'false',
    BILLING_ENABLED: 'false',
    BILLING_RECONCILIATION_MODE: 'off',
    MCP_TASKS_ENABLED: 'false',
    WORK_LOCATION_PROJECTION_ENABLED: 'false',
    // The pipeline's own build ran with staging values; this build serves the loopback origins
    // and must not pick up a deployment's publishing-host requirement.
    STUDIO_DEPLOYMENT_ENV: '',
    SKIP_ENV_VALIDATION: '1',
    NODE_ENV: 'production',
  };
  const stack = { webOrigin: topology.appUrl, apiOrigin: topology.apiUrl, serverEnv };
  process.env[STACK_MARKER] = JSON.stringify(stack);
  // The specs and helpers read these from the environment rather than from the config.
  for (const name of ['APP_URL', 'API_URL', 'PASSKEY_RP_ID', 'DOCS_MINTLIFY_ORIGIN', 'NODE_ENV']) {
    process.env[name] = serverEnv[name];
  }
  return stack;
}

/**
 * The stack this run starts for itself, or `undefined` when it drives an existing origin.
 *
 * @returns The stack when `CI` is set and `APP_URL` is not, or when the runner already chose one.
 */
export function acceptanceStack(): AcceptanceStack | undefined {
  const recorded = process.env[STACK_MARKER];
  if (recorded) return JSON.parse(recorded) as AcceptanceStack;
  if (process.env['APP_URL'] || !process.env['CI']) return undefined;
  return createStack();
}
