import { describe, expect, it } from 'vitest';

import runnerConfig from '../../apps/runner/cloudflare.config';

describe('Athena runner Cloudflare Worker configuration', () => {
  it('defaults to production runner queues and workflow', () => {
    const resolved = runnerConfig({ mode: undefined, isPreview: false });
    const explicit = runnerConfig({ mode: 'production', isPreview: false });

    expect(resolved.worker.name).toBe('docket-athena-runner');
    expect(explicit.worker.name).toBe('docket-athena-runner');
    expect(resolved.worker.env).toMatchObject({
      ATHENA_RUN_QUEUE: { name: 'docket-athena-runs' },
      ATHENA_WORKFLOW: {
        name: 'docket-athena-execution',
        worker: 'docket-athena-runner',
        exportName: 'AthenaExecutionWorkflow',
      },
    });
    expect(resolved.worker.triggers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'docket-athena-runs',
          deadLetterQueue: 'docket-athena-runs-dlq',
        }),
      ]),
    );
  });

  it('isolates staging runner Worker, queues, dead-letter queue, and workflow', () => {
    const resolved = runnerConfig({ mode: 'staging', isPreview: false });

    expect(resolved.worker.name).toBe('docket-athena-runner-staging');
    expect(resolved.worker.workersDev).toBe(true);
    expect(resolved.worker.env).toMatchObject({
      ATHENA_RUN_QUEUE: { name: 'docket-athena-runs-staging' },
      ATHENA_WORKFLOW: {
        name: 'docket-athena-execution-staging',
        worker: 'docket-athena-runner-staging',
        exportName: 'AthenaExecutionWorkflow',
      },
    });
    expect(resolved.worker.triggers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'docket-athena-runs-staging',
          deadLetterQueue: 'docket-athena-runs-dlq-staging',
        }),
      ]),
    );
  });

  it('accepts development and test modes for local workerd tests and rejects unknown modes', () => {
    expect(runnerConfig({ mode: 'development', isPreview: false }).worker.name).toBe(
      'docket-athena-runner',
    );
    expect(runnerConfig({ mode: 'test', isPreview: false }).worker.name).toBe(
      'docket-athena-runner',
    );
    expect(() => runnerConfig({ mode: 'preview', isPreview: false })).toThrow(
      'production, staging, development or test',
    );
  });
});
