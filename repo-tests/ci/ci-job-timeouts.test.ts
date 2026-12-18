import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseYaml, REPO_ROOT, type YamlValue } from '../../scripts/ci-gate-policy';

/** A parsed YAML mapping node. */
type YamlMap = Record<string, YamlValue>;

/** Narrows a parsed YAML node to a mapping. */
function isYamlMap(value: YamlValue | undefined): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the jobs mapping of the main CI workflow. */
function ciJobs(): YamlMap {
  const doc = parseYaml(readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8'));
  return isYamlMap(doc) && isYamlMap(doc['jobs']) ? doc['jobs'] : {};
}

describe('CI job time bounds', () => {
  it('bounds every CI job so a process that never exits frees its runner', () => {
    // A Vitest run that passed every test once sat in teardown for 2.5 hours on a pool runner,
    // because a job without `timeout-minutes` inherits GitHub's six-hour default.
    const jobs = ciJobs();
    const unbounded = Object.entries(jobs).flatMap(([id, job]) =>
      isYamlMap(job) && job['timeout-minutes'] !== undefined ? [] : [id],
    );

    expect(Object.keys(jobs).length).toBeGreaterThanOrEqual(8);
    expect(unbounded).toEqual([]);
  });

  it('bounds each test shard from its own matrix entry', () => {
    const test = ciJobs()['test'];
    const strategy = isYamlMap(test) ? test['strategy'] : undefined;
    const matrix = isYamlMap(strategy) ? strategy['matrix'] : undefined;
    const include = isYamlMap(matrix) ? matrix['include'] : undefined;
    const shards = Array.isArray(include) ? include.filter(isYamlMap) : [];

    expect(isYamlMap(test) ? test['timeout-minutes'] : undefined).toBe('${{ matrix.timeout }}');
    expect(shards.length).toBeGreaterThanOrEqual(3);
    for (const shard of shards) {
      expect(typeof shard['timeout']).toBe('number');
    }
  });
});
