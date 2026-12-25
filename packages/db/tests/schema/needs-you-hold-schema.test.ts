import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { needsYouHold } from '../../src/schema';

describe('Needs you hold storage', () => {
  const holds = getTableConfig(needsYouHold);

  it('removes a hold, and so returns its item, with its owner, Athena session, or person asked', () => {
    expect(
      holds.foreignKeys
        .map((key) => [getTableConfig(key.reference().foreignTable).name, key.onDelete])
        .sort(),
    ).toEqual([
      ['actor', 'cascade'],
      ['agent_session', 'cascade'],
      ['user', 'cascade'],
    ]);
  });

  it('keeps one hold per person and item, and indexes recent deferrals', () => {
    const unique = holds.indexes.find((i) => i.config.name === 'needs_you_hold_owner_item_uq');
    expect(unique?.config.unique).toBe(true);
    const deferred = holds.indexes.find(
      (i) => i.config.name === 'needs_you_hold_owner_deferred_idx',
    );
    expect(deferred).toBeDefined();
  });

  it('ties a context request to exactly one target, an answer to its time, and keeps defer counts nonnegative', () => {
    expect(holds.checks.map((check) => check.name).sort()).toEqual([
      'needs_you_hold_answer_check',
      'needs_you_hold_defer_count_check',
      'needs_you_hold_target_check',
    ]);
  });
});
