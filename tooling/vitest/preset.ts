import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** The package that ships PGlite's WASM build of Postgres. */
const PGLITE_PACKAGE = '@electric-sql/pglite';

/** The dependency maps of a package manifest that can put PGlite in a test process. */
interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Options for {@link docketVitest}.
 */
export interface DocketVitestOptions {
  /** Test environment. `node` for libraries/API, `jsdom` for React components. */
  environment?: 'node' | 'jsdom';
  /** Enable the React plugin (for `.tsx` component tests). */
  react?: boolean;
  /** Extra setup files (relative to the package root). */
  setupFiles?: string[];
  /**
   * Modules Vitest runs once in the main process before any test file, for work every file would
   * otherwise repeat (relative to the package root). `@docket/api` builds its migrated PGlite
   * snapshot here rather than replaying the schema in each of its ~400 database-backed files.
   */
  globalSetup?: string[];
  /** Custom environment variables assigned by Vitest before running tests. */
  env?: Partial<NodeJS.ProcessEnv>;
  /**
   * Coverage threshold (% for statements/branches/functions/lines).
   *
   * Defaults to 90. The "trust spine" — packages where a silent coverage gap means
   * a security hole or data corruption, and that are pure enough for honest full
   * coverage (`@docket/authz`, `@docket/auth`, `@docket/env`, `domain packages`,
   * `@docket/db`) — opts into `100`. Apps, UI, and IO adapters stay at the default.
   */
  coverageThreshold?: number;
  /**
   * Extra globs (relative to package root) to exclude from coverage — for IO
   * boundaries that can only be exercised by mock-wiring tests or a live service
   * (e.g. a DB-driver migration runner). We don't write mock-wiring tests to chase
   * those lines; they're verified by really running in dev/prod.
   */
  coverageExclude?: string[];
  /**
   * Globs (relative to package root) that coverage is measured over.
   *
   * Defaults to `['src/**\/*.{ts,tsx}']` — every source file, which is right for a
   * library or service where the whole package is unit-tested. A large *app* (e.g.
   * `@docket/web`) is verified primarily by typecheck/lint and by running it, not by
   * unit-testing every component; such a package narrows this to the small set of
   * pure, behavior-bearing modules that warrant their own unit test, so coverage
   * stays a meaningful gate rather than a chase over wiring/UI code.
   */
  coverageInclude?: string[];
  /** Per-test timeout in milliseconds. */
  testTimeout?: number;
  /** Per-hook timeout in milliseconds. */
  hookTimeout?: number;
  /** Whether separate test files may run concurrently. Defaults to Vitest's parallel behavior. */
  fileParallelism?: boolean;
  /**
   * Worker isolation model. Defaults to `forks` for a suite that loads PGlite and `threads` for
   * every other suite; see {@link defaultPool}.
   *
   * PGlite is WASM, and V8 shares its WASM code bookkeeping across every isolate in a process.
   * When PGlite instances tear down on one worker thread while another thread boots one, a suite
   * that passed every assertion either aborts with
   * `Check failed: jit_page_->allocations_.erase(addr) == 1` and SIGILL, or leaves a worker thread
   * that `Worker.terminate()` cannot stop, so Vitest's exit blocks joining it and the run never
   * ends. A process per worker gives each PGlite instance its own V8 and nothing to race over.
   * Pass this only to override the choice for a suite the detection cannot see.
   */
  pool?: 'threads' | 'forks';
  /**
   * Globs (relative to package root) that Vitest collects test files from.
   *
   * Defaults to `['tests/**\/*.{test,spec}.{ts,tsx}']`, this repo's per-package test-file
   * convention. The repo-root config overrides this to `repo-tests/**\/*...` instead, since the
   * root-level suites (CI config, launch-record reconciliation, tooling scripts) live outside any
   * package's own `tests/` directory.
   */
  include?: string[];
}

/**
 * The single, standardized Vitest configuration every Docket package uses.
 *
 * Each package's `vite.config.ts` is a one-liner: `export default docketVitest({...})`.
 * Coverage is the v8 provider over `src` (excluding tests + type-declaration files),
 * with `all: true` so untested files count. The threshold defaults to 90% and the
 * trust-spine packages opt into 100% via {@link DocketVitestOptions.coverageThreshold}.
 * The bar is met with MEANINGFUL tests (real behavior), never brittle wiring/tautology
 * tests. Generous timeouts keep the heavily-parallel full-suite run reliable.
 */
export function docketVitest(options: DocketVitestOptions = {}) {
  const {
    environment = 'node',
    react: useReact,
    setupFiles = [],
    globalSetup = [],
    env = {},
    coverageThreshold = 90,
    coverageExclude = [],
    coverageInclude = ['src/**/*.{ts,tsx}'],
    testTimeout = 30_000,
    hookTimeout = 180_000,
    fileParallelism = true,
    pool = defaultPool(env),
    include = ['tests/**/*.{test,spec}.{ts,tsx}'],
  } = options;
  return defineConfig({
    plugins: useReact ? [react()] : [],
    test: {
      globals: true,
      environment,
      setupFiles,
      globalSetup,
      env,
      unstubEnvs: true,
      // Threads start faster than forks when Turbo already runs package suites concurrently, but
      // a suite that loads PGlite gets forks; see DocketVitestOptions.pool.
      pool,
      fileParallelism,
      include,
      // Turbo runs every package's vitest concurrently, so the machine is heavily
      // oversubscribed during `pnpm test`. PGlite/route bootstrap hooks can spend
      // real time waiting behind CPU-bound file workers, while per-test timeouts
      // stay tighter so assertion-level hangs still surface quickly.
      testTimeout,
      hookTimeout,
      // Coverage is gated, and every file matched by `include` counts whether or not a test
      // touched it — that was the `all: true` option through Vitest 3, and is the only behavior
      // in Vitest 4, which removed the option. Default 90% gives
      // headroom so we don't write brittle wiring/tautology tests to chase the last
      // few lines; the trust-spine packages pass coverageThreshold:100. Either bar is
      // met with MEANINGFUL behavior tests.
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json-summary', 'json'],
        include: coverageInclude,
        exclude: ['src/**/*.{test,spec}.{ts,tsx}', 'src/**/*.d.ts', ...coverageExclude],
        thresholds: {
          statements: coverageThreshold,
          branches: coverageThreshold,
          functions: coverageThreshold,
          lines: coverageThreshold,
        },
      },
    },
  });
}

/**
 * Chooses the worker pool for a suite that does not pick one: `forks` when it loads PGlite.
 *
 * A suite loads PGlite when its environment selects the embedded driver (`pglite:` in
 * `DATABASE_URL`) or its package declares PGlite itself, as `@docket/db` does for the database
 * every migration and schema test boots. Vitest takes the working directory as the project root
 * unless told otherwise, and Turbo and pnpm run each package's suite from its own directory, so
 * the default manifest is the package's own.
 *
 * @param env - The environment the preset assigns to the test workers
 * @param packageDir - The directory holding the package's `package.json`
 * @returns `forks` when the suite's workers boot PGlite, `threads` otherwise
 */
export function defaultPool(
  env: Partial<NodeJS.ProcessEnv>,
  packageDir: string = process.cwd(),
): 'threads' | 'forks' {
  if (env['DATABASE_URL']?.startsWith('pglite:') === true) return 'forks';
  const manifest = JSON.parse(
    readFileSync(join(packageDir, 'package.json'), 'utf8'),
  ) as PackageManifest;
  const declaresPglite = [manifest.dependencies, manifest.devDependencies].some(
    (dependencies) => dependencies !== undefined && PGLITE_PACKAGE in dependencies,
  );
  return declaresPglite ? 'forks' : 'threads';
}
