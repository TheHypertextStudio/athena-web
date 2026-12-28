import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseYaml, REPO_ROOT } from '../../scripts/ci-gate-policy';

interface ReleaseStep {
  readonly if?: string;
  readonly run?: string;
}

interface ReleaseJob {
  readonly if: string;
  readonly steps: readonly ReleaseStep[];
}

interface ReleaseWorkflow {
  readonly on: {
    readonly workflow_dispatch: {
      readonly inputs: {
        readonly web_only: { readonly default: boolean };
        readonly allow_rollback: { readonly default: boolean };
      };
    };
  };
  readonly jobs: {
    readonly migrate: ReleaseJob;
    readonly 'deploy-runner': ReleaseJob & { readonly needs: readonly string[] };
    readonly 'deploy-web': ReleaseJob;
  };
}

const WORKFLOW_PATH = '.github/workflows/deploy-cloudflare.yml';
const workflow = parseYaml(
  readFileSync(join(REPO_ROOT, WORKFLOW_PATH), 'utf8'),
) as unknown as ReleaseWorkflow;

function stepRunning(job: ReleaseJob, command: string): number {
  return job.steps.findIndex(({ run }) => run?.includes(command));
}

describe('Cloudflare production release', () => {
  it('leaves out the database, API, and runner only when an operator asks for that', () => {
    const { migrate, 'deploy-runner': runner, 'deploy-web': web } = workflow.jobs;

    expect(workflow.on.workflow_dispatch.inputs.web_only.default).toBe(false);
    expect(workflow.on.workflow_dispatch.inputs.allow_rollback.default).toBe(false);
    expect(migrate.if).toContain('!inputs.web_only &&');
    expect(runner.needs).toEqual(['verify', 'deploy-api']);
    expect(runner.if).toContain("needs.deploy-api.result == 'success'");
    expect(web.if).toContain("needs.verify.result == 'success'");
    expect(web.if).toContain(
      "((needs.deploy-api.result == 'success' && needs.deploy-runner.result == 'success') || (inputs.web_only && needs.deploy-api.result == 'skipped' && needs.deploy-runner.result == 'skipped'))",
    );
  });

  it('compares the live API with the release before a web-only deployment', () => {
    const web = workflow.jobs['deploy-web'];
    const guard = stepRunning(web, 'verify-web-only-release.sh');

    expect(web.steps[guard]?.if).toBe('inputs.web_only');
    expect(guard).toBeLessThan(stepRunning(web, 'deploy:worker production'));
  });

  it('checks Containers access before it changes the database', () => {
    expect(stepRunning(workflow.jobs.migrate, '/containers/me')).toBe(0);
  });
});
