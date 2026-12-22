import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { workClaim } from '../../src/schema';

describe('work queue claim storage', () => {
  const claims = getTableConfig(workClaim);

  it('removes a claim with its workspace, task, or claimant, but not with its blocker or answerer', () => {
    expect(
      claims.foreignKeys
        .map((key) => [getTableConfig(key.reference().foreignTable).name, key.onDelete])
        .sort(),
    ).toEqual([
      ['actor', 'cascade'],
      ['actor', 'set null'],
      ['organization', 'cascade'],
      ['task', 'cascade'],
      ['task', 'set null'],
    ]);
  });

  it('allows one live claim per task and finds claims by claimant and by review outcome', () => {
    expect(claims.indexes.map((index) => index.config.name).sort()).toEqual([
      'work_claim_claimant_idx',
      'work_claim_live_task_uq',
      'work_claim_review_idx',
    ]);
    const live = claims.indexes.find((index) => index.config.name === 'work_claim_live_task_uq');
    expect(live?.config.unique).toBe(true);
    expect(live?.config.where).toBeDefined();
  });

  it('ties a released claim to one outcome, and an answer to its time', () => {
    expect(claims.checks.map((check) => check.name).sort()).toEqual([
      'work_claim_blocker_answer_check',
      'work_claim_outcome_check',
      'work_claim_released_outcome_check',
    ]);
  });
});
