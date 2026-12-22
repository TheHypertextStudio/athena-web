import { join } from 'node:path';

import { defineConfig, devices } from '@playwright/test';
import type { PlaywrightTestConfig } from '@playwright/test';

import { acceptanceStack } from './e2e/acceptance-stack';
import type { AcceptanceStack } from './e2e/acceptance-stack';
import { ORIGIN, TIMEOUTS } from './e2e/helpers/constants';

/**
 * Playwright e2e configuration.
 *
 * The specs drive the **running dev stack** (`pnpm dev`) over its self-signed HTTPS origin, sign
 * up throwaway accounts (the embedded pglite dev DB is disposable), and exercise real passwordless
 * passkey ceremonies via a CDP virtual authenticator (see `e2e/helpers/fixtures.ts`). Run the whole
 * suite with `pnpm test:e2e`; target a different origin with `APP_URL=…`. The origin/RP id and the
 * named timeouts come from `e2e/helpers/constants.ts` (one source of truth).
 *
 * A CI run without `APP_URL` starts its own stack instead (see `e2e/acceptance-stack.ts`) and runs
 * the release suite, which is how the shared Studio pipeline's browser acceptance runs.
 *
 * Serial single-worker on purpose: every spec mutates the one shared embedded dev database.
 */
/**
 * The default frame every spec runs in.
 *
 * @remarks
 * 1440 is the shell's rail-docking width (`RAIL_DOCK_QUERY` in `@docket/ui`'s `AppShell`), so this
 * is the layout where the right rail is a panel *beside* `<main>` rather than an overlay — the
 * arrangement specs assume whenever they reach for the Tasks or Agenda panel, and the width the
 * design review shoots. Specs that need a narrower frame override it locally with
 * `test.use({ viewport })`.
 */
const VIEWPORT = { width: 1440, height: 900 } as const;

/** Directory holding every spec. */
const TEST_DIR = join(import.meta.dirname, 'e2e');

/**
 * The journeys a release may not ship without: every primary screen settling, the shared roster,
 * Workers routing parity, daily planning from confirmation through accepted history, and the flows
 * shared with Docket for Android.
 */
const RELEASE_SPECS = [
  'release/**/*.spec.ts',
  'work/daily-planning-flow.spec.ts',
  'work/daily-planning-activity.spec.ts',
  'work/daily-planning-day-review.spec.ts',
  'work/daily-planning-short-blocks.spec.ts',
  'flows/flows.spec.ts',
].map((pattern) => join(TEST_DIR, pattern));

const stack = acceptanceStack();

/**
 * Which specs a run selects.
 *
 * @remarks
 * The self-hosted CI run defaults to the release suite, and everything else to the whole suite.
 * A CI job that drives its own stack through `APP_URL` sets `E2E_SUITE=release` to run the same
 * release suite. Evidence runs (`E2E_EVIDENCE=1`) always see every spec.
 *
 * @throws When `E2E_SUITE` names neither `release` nor `all`.
 */
function selectedSuite(): 'release' | 'all' {
  if (process.env['E2E_EVIDENCE'] === '1') return 'all';
  const requested = process.env['E2E_SUITE'];
  if (requested === undefined) return stack ? 'release' : 'all';
  if (requested === 'release' || requested === 'all') return requested;
  throw new Error(`E2E_SUITE must be "release" or "all", received "${requested}".`);
}

const SUITE = selectedSuite();

/**
 * Start the API, then a production build of the web app, for a self-hosted run.
 *
 * @remarks
 * The web server's timeout covers a full `next build`; the API's covers migrating a fresh
 * database. Both are killed with their process group when the run ends.
 */
function webServers(self: AcceptanceStack): NonNullable<PlaywrightTestConfig['webServer']> {
  const command = (server: 'api' | 'web'): string =>
    `bash ${join(TEST_DIR, 'tools/acceptance-stack.sh')} ${server}`;
  return [
    {
      name: 'API',
      command: command('api'),
      url: `${self.apiOrigin}/v1/health`,
      env: { ...self.serverEnv },
      timeout: 5 * 60_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      name: 'Web',
      command: command('web'),
      url: `${self.webOrigin}/sign-in`,
      env: { ...self.serverEnv },
      timeout: 30 * 60_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
  ];
}

export default defineConfig({
  testDir: TEST_DIR,
  testMatch: SUITE === 'release' ? RELEASE_SPECS : '**/*.spec.ts',
  // Evidence capture, not regression tests: these drive the app to take screenshots for human
  // review and assert little or nothing, while accounting for two thirds of the suite's runtime.
  // Run them deliberately with `pnpm test:e2e:evidence`, which sets E2E_EVIDENCE=1.
  testIgnore:
    process.env['E2E_EVIDENCE'] === '1'
      ? []
      : ['**/*-shots.spec.ts', '**/verify-*.spec.ts', '**/*-evidence.spec.ts'],
  fullyParallel: false,
  workers: 1,
  // Retry in CI so a transient timing race (e.g. an async auto-scroll landing mid-assertion) fails
  // the whole suite only when it reproduces, not on a single unlucky run. One retry, not two:
  // every extra attempt is another full `timeout` added to the worst case, and a race that
  // survives two attempts is a bug report rather than a flake.
  retries: process.env['CI'] ? 1 : 0,
  forbidOnly: !!process.env['CI'],
  // The budget a test gets before it is called stuck, NOT a budget for compiling the app. Raising
  // it to absorb Turbopack's on-demand compile only converts a stall into a longer stall — every
  // extra second is spent by whichever test is unlucky, multiplied by the retries. A test that
  // genuinely needs more than this fails fast and loud, which is the more useful answer.
  timeout: 120_000,
  expect: { timeout: TIMEOUTS.ui },
  reporter: 'list',
  ...(stack ? { webServer: webServers(stack) } : {}),
  use: {
    baseURL: stack?.webOrigin ?? ORIGIN,
    ignoreHTTPSErrors: true,
    headless: true,
    viewport: VIEWPORT,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // `devices['Desktop Chrome']` carries its own 1280x720 viewport, and a project-level `use` wins
  // over the top-level one — so the viewport has to be re-applied *after* the device spread or the
  // setting above is silently discarded.
  //
  // The project's own `workers: 1` keeps the suite serial when a caller passes `--workers=N`: the
  // CLI flag replaces the top-level limit, but not a project's.
  projects: [
    {
      name: 'chromium',
      workers: 1,
      use: { ...devices['Desktop Chrome'], viewport: VIEWPORT },
    },
  ],
});
