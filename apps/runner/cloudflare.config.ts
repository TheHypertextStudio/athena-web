import { execFileSync } from 'node:child_process';

import { bindings, defineConfig, exports, triggers } from 'cf/config';

function resolveBuildRevision(): string {
  const fromEnv = process.env['DOCKET_BUILD_REVISION']?.trim();
  if (fromEnv) return fromEnv;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() || 'dev';
  } catch {
    return 'dev';
  }
}

const buildRevision = resolveBuildRevision();

/** The Athena runner: takes runs from a queue, executes each as a Workflow, and dispatches Docket's schedules. */
export default defineConfig(({ mode = 'production' }) => {
  if (mode !== 'production' && mode !== 'staging' && mode !== 'development' && mode !== 'test') {
    throw new Error('Select production, staging, development or test with --mode.');
  }
  const isStaging = mode === 'staging';
  const name = isStaging ? 'docket-athena-runner-staging' : 'docket-athena-runner';
  const runs = isStaging ? 'docket-athena-runs-staging' : 'docket-athena-runs';
  const deadLetterQueue = isStaging ? 'docket-athena-runs-dlq-staging' : 'docket-athena-runs-dlq';
  const execution = isStaging ? 'docket-athena-execution-staging' : 'docket-athena-execution';

  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    worker: {
      name,
      entrypoint: 'src/index.ts',
      compatibilityDate: '2026-07-16',
      compatibilityFlags: ['nodejs_compat'],
      // Docket's API reaches the runner at its workers.dev address.
      workersDev: true,
      observability: {
        enabled: true,
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
        traces: { enabled: true, headSamplingRate: 0.1 },
      },
      triggers: [
        triggers.scheduled({ schedule: '* * * * *' }),
        triggers.queue({
          name: runs,
          maxBatchSize: 10,
          maxBatchTimeout: 5,
          maxRetries: 5,
          retryDelay: 30,
          deadLetterQueue,
        }),
      ],
      env: {
        DOCKET_BUILD_REVISION: bindings.text(buildRevision),
        ATHENA_RUN_QUEUE: bindings.queue({ name: runs }),
        ATHENA_WORKFLOW: bindings.workflow({
          name: execution,
          worker: name,
          exportName: 'AthenaExecutionWorkflow',
        }),
      },
      exports: { AthenaExecutionWorkflow: exports.workflow({ name: execution }) },
    },
  };
});
