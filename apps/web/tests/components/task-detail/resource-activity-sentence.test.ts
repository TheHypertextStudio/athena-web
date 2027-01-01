import type { TaskActivityOut } from '@docket/connections/activity-contract';
import { describe, expect, it } from 'vitest';

import { activitySentence } from '@/components/task-detail/format-activity';

function entry(label: string, from: string | null, to: string | null): TaskActivityOut {
  return { type: 'updated', change: { field: 'resource', label, from, to } } as TaskActivityOut;
}

describe('activity sentences for resources', () => {
  it('says what kind of thing was added or removed', () => {
    expect(activitySentence(entry('Slack message', null, 'Ship it'))).toBe(
      'added the Slack message Ship it',
    );
    expect(activitySentence(entry('link', null, 'Brief'))).toBe('added the link Brief');
    expect(activitySentence(entry('file', 'plan.pdf', null))).toBe('removed the file plan.pdf');
  });

  it('reads entries recorded before kinds were named', () => {
    expect(activitySentence(entry('Resource', null, 'Brief'))).toBe('added the resource Brief');
  });
});
