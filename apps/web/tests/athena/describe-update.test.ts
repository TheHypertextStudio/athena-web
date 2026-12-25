/** A person approves an `update` call from this sentence, so it must name every change. */
import { describe, expect, it } from 'vitest';

import { describeToolActivity } from '../../src/lib/athena/describe-proposal';
import { describeUpdateCall } from '../../src/lib/athena/describe-update';

const ID = '01M41GY6TZ6Z6AF87E2RS56PRB';
const ONE_TASK = { entity: 'task', scope: { ids: [ID] } };

describe('describeUpdateCall', () => {
  it('names each change to one item', () => {
    expect(
      describeUpdateCall({
        ...ONE_TASK,
        set: { state: 'in_progress', priority: 'high', dueDate: '2026-12-28' },
      }),
    ).toBe('Move to In Progress · Set the priority to High · Set the due date to Dec 28, 2026');
  });

  it('says how many items change when it is more than one', () => {
    expect(
      describeUpdateCall({
        entity: 'project',
        scope: { ids: [ID, ID, ID] },
        set: { status: 'paused' },
      }),
    ).toBe('Move to Paused · 3 projects');
  });

  it('says a filter can reach every matching item', () => {
    expect(
      describeUpdateCall({
        entity: 'task',
        scope: { project: 'Venue' },
        set: { assignee: 'Maya Ortiz' },
      }),
    ).toBe('Set the assignee to Maya Ortiz · Every matching task');
  });

  it('never shows a record id', () => {
    expect(describeUpdateCall({ ...ONE_TASK, set: { assignee: ID } })).toBe('Change the assignee');
  });

  it('says when a field is cleared', () => {
    expect(
      describeUpdateCall({ ...ONE_TASK, set: { project: null, dueDate: null, description: '' } }),
    ).toBe('Clear the project · Clear the due date · Clear the description');
  });

  it('still names a field it has no wording for', () => {
    expect(
      describeUpdateCall({ ...ONE_TASK, set: { labels: ['Press'], title: 'Book the venue' } }),
    ).toBe('Change the labels · Rename to "Book the venue"');
  });

  it('has nothing to say when the call sets nothing', () => {
    expect(describeUpdateCall({ ...ONE_TASK, set: {} })).toBeNull();
    expect(
      describeToolActivity({
        action: 'update',
        technical: { toolName: 'update', input: ONE_TASK },
      }),
    ).toBe('Update');
  });

  it('describes a call that is summarized as only the tool name', () => {
    expect(
      describeToolActivity({
        action: 'update',
        technical: { toolName: 'update', input: { ...ONE_TASK, set: { state: 'done' } } },
      }),
    ).toBe('Move to Done');
  });

  it('keeps a summary that was written for the call', () => {
    expect(
      describeToolActivity({
        action: 'Start the release notes with CSV export',
        technical: { toolName: 'update', input: { ...ONE_TASK, set: { description: 'Export' } } },
      }),
    ).toBe('Start the release notes with CSV export');
  });
});
