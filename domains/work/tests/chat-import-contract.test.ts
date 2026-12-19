/** The docket-import/1 block a chatbot writes for Import from chat. */
import { describe, expect, it } from 'vitest';

import { DocketImport, formatDocketImport, parseDocketImport } from '../src/contracts/chat-import';

const fence = (json: unknown): string =>
  `Here is what we decided.\n\n\`\`\`docket-import\n${JSON.stringify(json, null, 2)}\n\`\`\`\n`;

const valid = {
  format: 'docket-import/1',
  title: 'Launch prep',
  context: 'We agreed to ship the beta on Friday.',
  items: [
    { id: 'p1', kind: 'project', title: 'Beta launch' },
    { id: 't1', kind: 'task', title: 'Write release notes', parent: 'p1', estimateMinutes: 30 },
    { id: 't2', kind: 'task', title: 'Publish build', parent: 'p1', dependsOn: ['t1'] },
    { id: 't3', kind: 'task', title: 'Email testers', due: '2026-12-21', labels: ['outreach'] },
  ],
};

describe('parseDocketImport', () => {
  it('returns every item of a valid block', () => {
    const result = parseDocketImport(fence(valid));
    expect(result.kind).toBe('block');
    if (result.kind !== 'block') return;
    expect(result.value.items.map((item) => item.id)).toEqual(['p1', 't1', 't2', 't3']);
    expect(result.value.context).toBe(valid.context);
  });

  it('reads the last block when the answer has several', () => {
    const earlier = { ...valid, items: [{ id: 'x', kind: 'task', title: 'Old' }] };
    const result = parseDocketImport(`${fence(earlier)}\n${fence(valid)}`);
    expect(result.kind === 'block' && result.value.items).toHaveLength(4);
  });

  it('treats text with no block as prose', () => {
    expect(parseDocketImport('  Call the venue tomorrow.  ')).toEqual({
      kind: 'prose',
      text: 'Call the venue tomorrow.',
    });
  });

  it('names the item and field when a required field is missing', () => {
    const result = parseDocketImport(fence({ ...valid, items: [{ id: 't1', kind: 'task' }] }));
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.issues[0]?.path).toEqual(['items', 0, 'title']);
  });

  it('reads a refused block as far as it goes, so it can be shown as a plan', () => {
    const result = parseDocketImport(
      fence({
        format: 'docket-import/1',
        title: '  Launch prep ',
        items: [
          { id: 'p1', kind: 'project', title: 'Beta launch', due: '2026-12-21' },
          { id: 't1', kind: 'task', title: 'Email testers', parent: 'p1', due: 'Friday' },
          'not an item',
          { kind: 'chore', title: '  ' },
        ],
      }),
    );
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.draft).toEqual({
      title: 'Launch prep',
      items: [
        { index: 0, id: 'p1', kind: 'project', title: 'Beta launch', due: '2026-12-21' },
        { index: 1, id: 't1', kind: 'task', title: 'Email testers', parent: 'p1' },
        { index: 3 },
      ],
    });
  });

  it('reads a block whose fields are right but whose links are broken, naming each item', () => {
    const result = parseDocketImport(
      fence({
        format: 'docket-import/1',
        items: [{ id: 't1', kind: 'task', title: 'Write it', parent: 'p9' }],
      }),
    );
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.draft?.items).toEqual([
      { index: 0, id: 't1', kind: 'task', title: 'Write it', parent: 'p9' },
    ]);
    expect(result.issues).toEqual([
      expect.objectContaining({
        rule: 'parent-not-project',
        item: { title: 'Write it', id: 't1', kind: 'task' },
      }),
    ]);
  });

  it('has nothing to read when the block is not valid JSON', () => {
    const result = parseDocketImport('```docket-import\n{"format": \n```');
    expect(result.kind === 'invalid' && result.draft).toBeUndefined();
  });

  it('reports unknown references alongside field errors, so one paste lists every fix', () => {
    const result = parseDocketImport(
      fence({
        ...valid,
        items: [
          { id: 't1', kind: 'task', title: 'Draft', parent: 'p9', dependsOn: ['t3'] },
          { id: 't2', kind: 'task' },
        ],
      }),
    );
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    // Issues read in item order, so each item's fixes sit together.
    expect(result.issues).toEqual([
      {
        path: ['items', 0, 'parent'],
        message: '"p9" is not a project in this import.',
        kind: 'reference',
        rule: 'parent-not-project',
        ref: 'p9',
        item: { title: 'Draft', id: 't1', kind: 'task' },
      },
      {
        path: ['items', 0, 'dependsOn', 0],
        message: 'No item has id "t3".',
        kind: 'reference',
        rule: 'unknown-dependency',
        ref: 't3',
        item: { title: 'Draft', id: 't1', kind: 'task' },
      },
      expect.objectContaining({ path: ['items', 1, 'title'], kind: 'shape' }),
    ]);
  });

  it('rejects JSON that does not parse', () => {
    const result = parseDocketImport('```docket-import\n{ "format": \n```');
    expect(result.kind === 'invalid' && result.issues[0]?.message).toMatch(/not valid JSON/);
  });

  it('rejects a dependency cycle', () => {
    const result = parseDocketImport(
      fence({
        format: 'docket-import/1',
        items: [
          { id: 'a', kind: 'task', title: 'A', dependsOn: ['b'] },
          { id: 'b', kind: 'task', title: 'B', dependsOn: ['a'] },
        ],
      }),
    );
    expect(result.kind === 'invalid' && result.issues[0]?.message).toMatch(/cycle/);
    expect(result.kind === 'invalid' && result.issues[0]?.rule).toBe('dependency-cycle');
  });

  it('rejects references to unknown ids, wrong parents, and cross-kind dependencies', () => {
    const result = parseDocketImport(
      fence({
        format: 'docket-import/1',
        items: [
          { id: 'p', kind: 'project', title: 'P' },
          { id: 't', kind: 'task', title: 'T', parent: 't2', dependsOn: ['p', 'ghost'] },
          { id: 't2', kind: 'task', title: 'T2' },
          { id: 't2', kind: 'task', title: 'Dup' },
        ],
      }),
    );
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    const messages = result.issues.map((issue) => issue.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Item id "t2" is repeated.',
        '"t2" is not a project in this import.',
        'A task can only depend on another task.',
        'No item has id "ghost".',
      ]),
    );
    // Callers word their own copy from the stable rule and the id it names.
    expect(result.issues.map((issue) => [issue.kind, issue.rule, issue.ref])).toEqual(
      expect.arrayContaining([
        ['reference', 'repeated-id', 't2'],
        ['reference', 'parent-not-project', 't2'],
        ['reference', 'dependency-kind', 'p'],
        ['reference', 'unknown-dependency', 'ghost'],
      ]),
    );
  });

  it('rejects a wrong format tag and unknown fields', () => {
    const wrongTag = parseDocketImport(fence({ ...valid, format: 'docket-import/2' }));
    const extra = parseDocketImport(
      fence({ ...valid, items: [{ id: 't', kind: 'task', title: 'T', owner: 'me' }] }),
    );
    expect(wrongTag.kind).toBe('invalid');
    expect(extra.kind).toBe('invalid');
  });

  it('rejects a project with a parent and an item that depends on itself', () => {
    const result = parseDocketImport(
      fence({
        format: 'docket-import/1',
        items: [
          { id: 'p', kind: 'project', title: 'P', parent: 'q' },
          { id: 'q', kind: 'project', title: 'Q' },
          { id: 't', kind: 'task', title: 'T', dependsOn: ['t'] },
        ],
      }),
    );
    expect(result.kind === 'invalid' && result.issues.map((issue) => issue.rule)).toEqual([
      'project-parent',
      'self-dependency',
    ]);
  });
});

describe('DocketImport', () => {
  it('applies the same cross-item rules as parseDocketImport', () => {
    expect(DocketImport.safeParse(valid).success).toBe(true);
    const repeated = DocketImport.safeParse({
      ...valid,
      items: [...valid.items, { id: 't1', kind: 'task', title: 'Again' }],
    });
    expect(repeated.success).toBe(false);
    expect(repeated.error?.issues[0]?.path).toEqual(['items', 4, 'id']);
  });
});

describe('formatDocketImport', () => {
  it('indents the block and trims the reply', () => {
    const text = '\n Summary.\n\n```docket-import\n{"format":"docket-import/1","items":[]}\n```\n';

    expect(formatDocketImport(text)).toBe(
      'Summary.\n\n```docket-import\n{\n  "format": "docket-import/1",\n  "items": []\n}\n```',
    );
  });

  it('keeps a block that is not valid JSON exactly as written', () => {
    const text = 'Summary.\n\n```docket-import\n{"format": oops}\n```';

    expect(formatDocketImport(` ${text} `)).toBe(text);
  });
});

describe('parseDocketImport issue items', () => {
  it('names the item each issue concerns by its title, id and kind', () => {
    const parsed = parseDocketImport(
      fence({
        format: 'docket-import/1',
        items: [
          { id: 'p1', kind: 'project', title: 'Beta launch' },
          { id: 't2', kind: 'task', title: '  Mail the list  ', due: 'Friday' },
          { id: 't3', kind: 'task' },
        ],
      }),
    );

    expect(parsed.kind).toBe('invalid');
    const items = parsed.kind === 'invalid' ? parsed.issues.map((issue) => issue.item) : [];
    expect(items).toEqual([
      { title: 'Mail the list', id: 't2', kind: 'task' },
      { id: 't3', kind: 'task' },
    ]);
  });
});
