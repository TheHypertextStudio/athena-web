/** Import from chat words each broken cross-item rule itself, from the rule and the id it names. */
import { DOCKET_IMPORT_RULES, type DocketImportIssue } from '@docket/work/chat-import-contract';
import { describe, expect, it } from 'vitest';

import { describeImportIssue } from '@/components/chat-import/describe-issue';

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
