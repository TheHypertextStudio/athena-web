/**
 * Import from a chatbot words each broken cross-item rule itself: for the person without the
 * reply's ids, and for the chatbot with them.
 */
import { DOCKET_IMPORT_RULES, type DocketImportIssue } from '@docket/work/chat-import-contract';
import { describe, expect, it } from 'vitest';

import {
  describeImportIssue,
  fixRequest,
  importIssueParts,
} from '@/components/chat-import/describe-issue';

const DOMAIN_MESSAGE = 'domain diagnostic that must not reach the screen';

function referenceIssue(overrides: Partial<DocketImportIssue>): DocketImportIssue {
  return {
    path: ['items', 2, 'dependsOn', 0],
    message: DOMAIN_MESSAGE,
    kind: 'reference',
    ...overrides,
  };
}

describe('describeImportIssue', () => {
  it('words every cross-item rule from the rule code, never from the domain message', () => {
    const lines = DOCKET_IMPORT_RULES.map((rule) =>
      describeImportIssue(referenceIssue({ rule, ref: 'ghost-ref' })),
    );
    for (const line of lines) {
      expect(line.startsWith('Item 3: ')).toBe(true);
      expect(line).not.toContain(DOMAIN_MESSAGE);
    }
    expect(new Set(lines).size).toBe(DOCKET_IMPORT_RULES.length);
  });

  it('names the id a reference rule concerns', () => {
    for (const rule of ['repeated-id', 'parent-not-project', 'unknown-dependency'] as const) {
      expect(describeImportIssue(referenceIssue({ rule, ref: 'ghost-ref' }))).toContain(
        '"ghost-ref"',
      );
    }
  });

  it('still explains a reference issue that carries no rule', () => {
    const line = describeImportIssue(referenceIssue({}));
    expect(line.startsWith('Item 3: ')).toBe(true);
    expect(line).not.toContain(DOMAIN_MESSAGE);
  });
});

describe('importIssueParts', () => {
  it('words every cross-item rule for the person without the reply’s ids', () => {
    const problems = DOCKET_IMPORT_RULES.map(
      (rule) => importIssueParts(referenceIssue({ rule, ref: 'ghost-ref' })).problem,
    );
    for (const problem of problems) {
      expect(problem).not.toContain('ghost-ref');
      expect(problem).not.toContain(DOMAIN_MESSAGE);
    }
    expect(new Set(problems).size).toBe(DOCKET_IMPORT_RULES.length);
  });

  it('names the item by its title, so the person can find it in the preview', () => {
    const parts = importIssueParts(
      referenceIssue({
        rule: 'unknown-dependency',
        ref: 't9',
        item: { id: 't3', kind: 'task', title: 'Email testers' },
      }),
    );
    expect(parts).toEqual({
      where: 'Email testers',
      problem: 'depends on an item that isn’t in this reply',
    });
  });
});

describe('fixRequest', () => {
  it('lists each problem with the id and title the chatbot wrote', () => {
    const request = fixRequest([
      referenceIssue({
        rule: 'parent-not-project',
        ref: 'p9',
        path: ['items', 0, 'parent'],
        item: { id: 't1', kind: 'task', title: 'Write it' },
      }),
      { path: ['items', 1, 'title'], message: DOMAIN_MESSAGE, kind: 'shape' },
    ]);
    expect(request.split('\n').slice(2)).toEqual([
      '- Item "t1" (Write it): its parent "p9" is not a project in this import.',
      '- Item 2: needs a title.',
    ]);
    expect(request).not.toContain(DOMAIN_MESSAGE);
  });
});
