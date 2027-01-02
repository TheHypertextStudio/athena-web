import { describe, expect, it } from 'vitest';

import { fieldReason } from '../../src/lib/field-reason';

describe('fieldReason', () => {
  it.each([
    [
      'title',
      { code: 'too_big', maximum: 200, origin: 'string' },
      'Title can be at most 200 characters.',
    ],
    ['name', { code: 'too_small', minimum: 1, origin: 'string' }, 'Name is required.'],
    [
      'estimateMinutes',
      { code: 'too_small', minimum: 0, origin: 'number' },
      'Estimate must be at least 0.',
    ],
    [
      'members.0.email',
      { code: 'invalid_format', format: 'email' },
      'Enter a valid email address.',
    ],
    ['dueDate', { code: 'invalid_format', format: 'date' }, 'Check the due date.'],
  ] as const)('says what is wrong with %s', (path, issue, sentence) => {
    expect(fieldReason({ [path]: [issue] })).toBe(sentence);
  });

  it('names no field a person would not recognise', () => {
    expect(fieldReason({ expectedRevision: [{ code: 'invalid_type' }] })).toBeUndefined();
    expect(fieldReason({ _: [{ code: 'invalid_value' }] })).toBeUndefined();
    expect(fieldReason(undefined)).toBeUndefined();
  });
});
