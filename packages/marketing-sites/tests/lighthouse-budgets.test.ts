import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aggregateSamples,
  auditRouteWithRetry,
  budgetFailures,
  median,
  type BudgetResult,
} from '../scripts/lighthouse-budgets.ts';

function sample(overrides: Partial<BudgetResult> = {}): BudgetResult {
  return {
    target: 'docket:/solutions/',
    performance: 100,
    accessibility: 100,
    bestPractices: 100,
    seo: 100,
    lcpMs: 90,
    cls: 0,
    tbtMs: 0,
    ...overrides,
  };
}

await test('median returns middle value for odd and average for even lengths', () => {
  assert.equal(median([100, 91, 99]), 99);
  assert.equal(median([90, 100]), 95);
  assert.equal(median([42]), 42);
});

await test('passing route runs once without retrying', async () => {
  let calls = 0;
  const outcome = await auditRouteWithRetry(() => {
    calls += 1;
    return Promise.resolve(sample());
  });
  assert.equal(calls, 1);
  assert.deepEqual(outcome.failures, []);
  assert.equal(outcome.summary.performance, 100);
});

await test('deterministic misses fail on attempt 1 without retrying', async () => {
  const cases: Partial<BudgetResult>[] = [
    { accessibility: 99 },
    { bestPractices: 96 },
    { seo: 92 },
    { cls: 0.25 },
  ];
  for (const overrides of cases) {
    let calls = 0;
    const outcome = await auditRouteWithRetry(() => {
      calls += 1;
      return Promise.resolve(sample(overrides));
    });
    assert.equal(calls, 1);
    assert.equal(outcome.failures.length, 1);
  }
});

await test('single transient performance spike retries to 3 samples and passes on median', async () => {
  const sequence = [
    sample({ performance: 91, lcpMs: 1392 }),
    sample({ performance: 100, lcpMs: 95 }),
    sample({ performance: 100, lcpMs: 88 }),
  ];
  let index = 0;
  const outcome = await auditRouteWithRetry(() => {
    const next = sequence.at(index);
    index += 1;
    if (!next) throw new Error('Unexpected extra Lighthouse call');
    return Promise.resolve(next);
  });
  assert.equal(index, 3);
  assert.equal(outcome.samples.length, 3);
  assert.equal(outcome.summary.performance, 100);
  assert.equal(outcome.summary.lcpMs, 95);
  assert.deepEqual(outcome.failures, []);
});

await test('persistent performance regression fails on median across 3 samples', async () => {
  const sequence = [
    sample({ performance: 91, lcpMs: 2600 }),
    sample({ performance: 90, lcpMs: 2700 }),
    sample({ performance: 92, lcpMs: 2550 }),
  ];
  let index = 0;
  const outcome = await auditRouteWithRetry(() => {
    const next = sequence.at(index);
    index += 1;
    if (!next) throw new Error('Unexpected extra Lighthouse call');
    return Promise.resolve(next);
  });
  assert.equal(index, 3);
  assert.equal(outcome.summary.performance, 91);
  assert.equal(outcome.summary.lcpMs, 2600);
  assert.deepEqual(outcome.failures, [
    'docket:/solutions/ performance 91 < 95',
    'docket:/solutions/ LCP 2600ms > 2500ms',
  ]);
});

await test('aggregateSamples keeps worst deterministic score when retrying timing misses', () => {
  const aggregated = aggregateSamples([
    sample({ performance: 91, accessibility: 100, cls: 0.01 }),
    sample({ performance: 100, accessibility: 98, cls: 0.12 }),
    sample({ performance: 100, accessibility: 100, cls: 0 }),
  ]);
  assert.equal(aggregated.performance, 100);
  assert.equal(aggregated.accessibility, 98);
  assert.equal(aggregated.cls, 0.12);
  assert.deepEqual(budgetFailures(aggregated), [
    'docket:/solutions/ accessibility 98 < 100',
    'docket:/solutions/ CLS 0.12 > 0.1',
  ]);
});
