import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from '../../scripts/ci-gate-policy';
import { defaultPool, docketVitest } from '../../tooling/vitest/preset';

describe('the shared Vitest preset worker pool', () => {
  it('runs a package that declares PGlite in separate processes', () => {
    expect(defaultPool({}, join(REPO_ROOT, 'packages/db'))).toBe('forks');
    expect(defaultPool({}, join(REPO_ROOT, 'packages/auth'))).toBe('forks');
    expect(defaultPool({}, join(REPO_ROOT, 'domains/notifications'))).toBe('forks');
    expect(defaultPool({}, join(REPO_ROOT, 'apps/api'))).toBe('forks');
  });

  it('runs a suite whose environment selects the embedded database in separate processes', () => {
    expect(
      defaultPool({ DATABASE_URL: 'pglite://memory://' }, join(REPO_ROOT, 'domains/billing')),
    ).toBe('forks');
  });

  it('keeps worker threads for a package that never loads PGlite', () => {
    expect(defaultPool({}, join(REPO_ROOT, 'packages/brand'))).toBe('threads');
    expect(defaultPool({ DATABASE_URL: 'postgres://localhost/docket' }, REPO_ROOT)).toBe('threads');
  });

  it('lets a package override the detected pool', () => {
    expect(docketVitest({ env: { DATABASE_URL: 'pglite://memory' } }).test?.pool).toBe('forks');
    expect(
      docketVitest({ env: { DATABASE_URL: 'pglite://memory' }, pool: 'threads' }).test?.pool,
    ).toBe('threads');
  });
});
