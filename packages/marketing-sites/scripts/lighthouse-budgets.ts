/** Metrics collected from one Lighthouse run against a single route. */
export interface BudgetResult {
  readonly target: string;
  readonly performance: number;
  readonly accessibility: number;
  readonly bestPractices: number;
  readonly seo: number;
  readonly lcpMs: number;
  readonly cls: number;
  readonly tbtMs: number;
}

/** One numeric metric key carried by {@link BudgetResult}. */
export type BudgetMetric = Exclude<keyof BudgetResult, 'target'>;

/** One Studio budget. Scores must reach a `min`, and timings must stay within a `max`. */
export interface Budget {
  readonly metric: BudgetMetric;
  readonly label: string;
  readonly bound: 'min' | 'max';
  readonly limit: number;
  readonly unit: string;
  /** True when shared-runner CPU jitter can cause transient misses worth retrying. */
  readonly timingSensitive: boolean;
}

/** Maximum number of Lighthouse samples collected for a route with a timing-sensitive miss. */
export const MAX_TIMING_SAMPLES = 3;

/** Studio Lighthouse budgets enforced on built marketing-site routes. */
export const BUDGETS: readonly Budget[] = [
  {
    metric: 'performance',
    label: 'performance',
    bound: 'min',
    limit: 95,
    unit: '',
    timingSensitive: true,
  },
  {
    metric: 'accessibility',
    label: 'accessibility',
    bound: 'min',
    limit: 100,
    unit: '',
    timingSensitive: false,
  },
  {
    metric: 'bestPractices',
    label: 'best-practices',
    bound: 'min',
    limit: 100,
    unit: '',
    timingSensitive: false,
  },
  {
    metric: 'seo',
    label: 'seo',
    bound: 'min',
    limit: 100,
    unit: '',
    timingSensitive: false,
  },
  {
    metric: 'lcpMs',
    label: 'LCP',
    bound: 'max',
    limit: 2500,
    unit: 'ms',
    timingSensitive: true,
  },
  {
    metric: 'cls',
    label: 'CLS',
    bound: 'max',
    limit: 0.1,
    unit: '',
    timingSensitive: false,
  },
  {
    metric: 'tbtMs',
    label: 'TBT',
    bound: 'max',
    limit: 200,
    unit: 'ms',
    timingSensitive: true,
  },
];

/** Aggregated result returned after evaluating one route across 1 to `maxSamples` runs. */
export interface RouteAuditOutcome {
  readonly summary: BudgetResult;
  readonly samples: readonly BudgetResult[];
  readonly failures: readonly string[];
}

/** Return true when a measured value misses a single budget definition. */
function missesBudget(value: number, budget: Budget): boolean {
  return budget.bound === 'min' ? value < budget.limit : value > budget.limit;
}

/** List every budget definition that a summary misses. */
export function missedBudgets(summary: BudgetResult): Budget[] {
  return BUDGETS.filter((budget) => missesBudget(summary[budget.metric], budget));
}

/** Format every budget miss for a route summary as human-readable lines. */
export function budgetFailures(summary: BudgetResult): string[] {
  return missedBudgets(summary).map(({ metric, label, bound, limit, unit }) => {
    const value = summary[metric];
    return `${summary.target} ${label} ${value}${unit} ${bound === 'min' ? '<' : '>'} ${limit}${unit}`;
  });
}

/** Return the median of a non-empty list of numbers. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? Number.NaN;
  const lower = sorted[middle - 1] ?? Number.NaN;
  const upper = sorted[middle] ?? Number.NaN;
  return (lower + upper) / 2;
}

/**
 * Combine multiple Lighthouse samples for one route.
 * Timing-sensitive metrics use the median so a single CPU spike does not fail CI while a real
 * regression still fails. Deterministic metrics keep the worst observed score so a flaky pass
 * cannot mask an accessibility, SEO, best-practices, or CLS issue.
 */
export function aggregateSamples(samples: readonly BudgetResult[]): BudgetResult {
  const first = samples.at(0);
  if (!first) throw new Error('Expected at least one Lighthouse sample');
  if (samples.length === 1) return first;

  return {
    target: first.target,
    performance: Math.round(median(samples.map((sample) => sample.performance))),
    accessibility: Math.min(...samples.map((sample) => sample.accessibility)),
    bestPractices: Math.min(...samples.map((sample) => sample.bestPractices)),
    seo: Math.min(...samples.map((sample) => sample.seo)),
    lcpMs: Math.round(median(samples.map((sample) => sample.lcpMs))),
    cls: Math.max(...samples.map((sample) => sample.cls)),
    tbtMs: Math.round(median(samples.map((sample) => sample.tbtMs))),
  };
}

/**
 * Audit one route, retrying only when every budget miss on the first sample is timing-sensitive.
 * Collects all `maxSamples` runs before evaluating the median so a persistent regression stays red.
 */
export async function auditRouteWithRetry(
  runSample: () => Promise<BudgetResult>,
  maxSamples: number = MAX_TIMING_SAMPLES,
): Promise<RouteAuditOutcome> {
  const first = await runSample();
  const samples: BudgetResult[] = [first];
  const initialMisses = missedBudgets(first);

  if (initialMisses.length === 0) {
    return { summary: first, samples, failures: [] };
  }

  const hasDeterministicMiss = initialMisses.some((budget) => !budget.timingSensitive);
  if (hasDeterministicMiss || maxSamples <= 1) {
    return { summary: first, samples, failures: budgetFailures(first) };
  }

  for (let attempt = 2; attempt <= maxSamples; attempt += 1) {
    samples.push(await runSample());
  }

  const summary = aggregateSamples(samples);
  return { summary, samples, failures: budgetFailures(summary) };
}
