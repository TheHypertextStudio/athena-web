import { describe, expect, it } from 'vitest';

import {
  PROBLEM_CATALOG,
  PROBLEM_CODES,
  problemDefinition,
  publicProblemTitle,
  REFUSAL_CODES,
  REFUSALS,
} from '../src';

/** Words that describe the software instead of what happened to the person's work. */
const SYSTEM_WORDS = /\b(conflicts?|state|requests?|payload|invalid|null|undefined|exception)\b/i;

describe('problem catalog', () => {
  it('has a title, a summary, a recovery and a status for every code', () => {
    for (const code of PROBLEM_CODES) {
      const definition = PROBLEM_CATALOG[code];
      expect(definition.title, code).toBeTruthy();
      expect(definition.summary, code).toBeTruthy();
      expect(definition.recovery, code).toBeTruthy();
      expect(definition.status, code).toBeGreaterThanOrEqual(400);
    }
  });

  it('words every refusal in plain language', () => {
    for (const code of REFUSAL_CODES) {
      expect(REFUSALS[code], code).not.toMatch(SYSTEM_WORDS);
      expect(REFUSALS[code], code).toMatch(/\.$/);
      expect(REFUSALS[code].length, code).toBeLessThanOrEqual(90);
    }
  });

  it('looks up a code by name', () => {
    expect(publicProblemTitle('changed_elsewhere')).toBe(PROBLEM_CATALOG.changed_elsewhere.title);
    expect(problemDefinition('changed_elsewhere')).toBe(PROBLEM_CATALOG.changed_elsewhere);
  });

  it('returns nothing for a code the catalog lacks', () => {
    expect(problemDefinition('toString')).toBeUndefined();
    expect(problemDefinition('a_newer_code')).toBeUndefined();
  });
});
