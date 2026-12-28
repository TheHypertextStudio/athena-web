import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  PLANNING_EVENT_KINDS,
  dailyPlanDay,
  dailyPlanReview,
  planningEvent,
} from '../../src/schema';

describe('daily planning storage', () => {
  it('keeps one draft per day and one decision per unfinished item', () => {
    const day = getTableConfig(dailyPlanDay);
    const review = getTableConfig(dailyPlanReview);

    expect(day.indexes.map((index) => index.config.name)).toContain('daily_plan_day_hub_date_uq');
    expect(review.indexes.map((index) => index.config.name)).toContain(
      'daily_plan_review_source_uq',
    );
    expect(day.foreignKeys.map((key) => getTableConfig(key.reference().foreignTable).name)).toEqual(
      ['hub'],
    );
    expect(
      review.foreignKeys.map((key) => getTableConfig(key.reference().foreignTable).name),
    ).toEqual(['hub', 'daily_plan_item']);
    expect(
      day.columns.find((column) => column.name === 'updated_at')?.onUpdateFn?.(),
    ).toBeInstanceOf(Date);
  });

  it('keeps planning events on the owning Hub, indexed by day and by task', () => {
    const events = getTableConfig(planningEvent);
    expect(
      events.foreignKeys.map((key) => getTableConfig(key.reference().foreignTable).name),
    ).toEqual(['hub']);
    expect(events.indexes.map((index) => index.config.name).sort()).toEqual([
      'planning_event_hub_date_idx',
      'planning_event_hub_task_idx',
    ]);
    expect(PLANNING_EVENT_KINDS).toEqual([
      'deferred',
      'removed',
      'carried_over',
      'completed',
      'added',
      'reopened',
      'timeboxed',
    ]);
  });
});
