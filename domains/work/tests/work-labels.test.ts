import { expect, it } from 'vitest';

import { WORK_STATUS_CATEGORIES } from '../src/contracts/work-status';
import { Priority } from '../src/task-contract';
import { CATEGORY_ORDER, categoryRank, PRIORITY_ORDER } from '../src/work-labels';

it('orders every category and every priority', () => {
  expect(CATEGORY_ORDER).toEqual(WORK_STATUS_CATEGORIES);
  expect([...PRIORITY_ORDER].sort()).toEqual([...Priority.options].sort());
  expect(categoryRank('started')).toBeLessThan(categoryRank('completed'));
  expect(categoryRank(undefined)).toBe(CATEGORY_ORDER.length);
});
