/**
 * Keeps generic error text out of the product. Every code the server can send is run through the
 * same function the app uses, so a new code with system wording or a useless link fails here.
 */
import { describe, expect, it } from 'vitest';

import { PROBLEM_CODES } from '@/lib/contracts/errors';
import { failureAction, failurePresentation } from '@/lib/failure-presentation';
import { ApiRequestError } from '@/lib/query-core';

/** Words that describe the software instead of what happened to the person's work. */
const SYSTEM_WORDS = /\b(conflicts?|state|requests?|requested|payload|invalid)\b/i;

const OPERATION = 'Could not rename the task.';

describe('what a person reads when something fails', () => {
  it.each(PROBLEM_CODES)('%s names the action and links somewhere useful or nowhere', (code) => {
    const failure = failurePresentation(
      new ApiRequestError({ message: OPERATION, status: 409, code }),
      'That change didn’t save.',
    );

    expect(failure.title).toBe(OPERATION);
    expect(failure.detail ?? '').not.toMatch(SYSTEM_WORDS);
    const action = failureAction(failure);
    if (action && 'href' in action) {
      expect(action.href).not.toBe('/today');
      expect(action.label).not.toBe('Return to Docket');
    }
  });
});
