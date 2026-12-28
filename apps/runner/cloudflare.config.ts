import { execFileSync } from 'node:child_process';

import { bindings, defineConfig, exports, triggers } from 'cf/config';

const name = 'docket-athena-runner';
const runs = 'docket-athena-runs';
const execution = 'docket-athena-execution';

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
export default defineConfig({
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
        deadLetterQueue: 'docket-athena-runs-dlq',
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
});
