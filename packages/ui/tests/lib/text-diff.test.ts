import { describe, expect, it } from 'vitest';

import { diffDocument } from '../../src/lib/document-diff';
import { computeDiffStats, diffLines, diffList, diffWords } from '../../src/lib/text-diff';

describe('diffWords', () => {
  it('reconstructs both inputs verbatim and highlights only the changed phrase', () => {
    const before = 'Ship the beta on Tuesday morning.';
    const after = 'Ship the release candidate on Friday morning.';
    const tokens = diffWords(before, after);

    const rebuiltBefore = tokens
      .filter((token) => token.kind !== 'added')
      .map((token) => token.text)
      .join('');
    const rebuiltAfter = tokens
      .filter((token) => token.kind !== 'removed')
      .map((token) => token.text)
      .join('');

    expect(rebuiltBefore).toBe(before);
    expect(rebuiltAfter).toBe(after);
    const removedText = tokens
      .filter((token) => token.kind === 'removed')
      .map((token) => token.text)
      .join('');
    const addedText = tokens
      .filter((token) => token.kind === 'added')
      .map((token) => token.text)
      .join('');
    expect(removedText).toContain('beta');
    expect(addedText).toContain('release');
    expect(addedText).toContain('candidate');
  });

  it('returns one equal token when both sides match', () => {
    expect(diffWords('Same copy', 'Same copy')).toEqual([{ kind: 'equal', text: 'Same copy' }]);
  });

  it('falls back cleanly when input exceeds the LCS token ceiling', () => {
    const before = Array.from({ length: 600 }, (_, i) => `old${i}`).join(' ');
    const after = Array.from({ length: 600 }, (_, i) => `new${i}`).join(' ');
    const tokens = diffWords(before, after);
    expect(tokens.some((token) => token.kind === 'removed')).toBe(true);
    expect(tokens.some((token) => token.kind === 'added')).toBe(true);
  });
});

describe('diffLines', () => {
  it('pairs single-line replacements with intra-line word segments', () => {
    const result = diffLines('Original brief', 'A much longer revised brief');
    expect(result.truncatedExcerptOnly).toBe(false);
    expect(result.stats).toEqual({
      linesAdded: 1,
      linesRemoved: 1,
      wordsAdded: 4,
      wordsRemoved: 1,
      kind: 'changed',
    });
    const hunk = result.hunks[0];
    expect(hunk?.kind).toBe('lines');
    if (hunk?.kind !== 'lines') return;
    expect(hunk.lines).toHaveLength(2);
    expect(hunk.lines[0]?.kind).toBe('removed');
    expect(hunk.lines[0]?.text).toBe('Original brief');
    expect(hunk.lines[1]?.kind).toBe('added');
    expect(hunk.lines[1]?.text).toBe('A much longer revised brief');
    expect(
      hunk.lines[1]?.segments.some((s) => s.kind === 'equal' && s.text.includes('brief')),
    ).toBe(true);
  });

  it('collapses long unchanged context runs between separate edits', () => {
    const before = [
      'Line 1 changed',
      'Context 2',
      'Context 3',
      'Context 4',
      'Context 5',
      'Context 6',
      'Context 7',
      'Context 8',
      'Context 9',
      'Line 10 changed',
    ].join('\n');
    const after = [
      'Line 1 updated',
      'Context 2',
      'Context 3',
      'Context 4',
      'Context 5',
      'Context 6',
      'Context 7',
      'Context 8',
      'Context 9',
      'Line 10 updated',
    ].join('\n');
    const result = diffLines(before, after, { contextLines: 1 });
    expect(result.hunks.map((hunk) => hunk.kind)).toEqual(['lines', 'collapsed', 'lines']);
    const collapsed = result.hunks[1];
    if (collapsed?.kind !== 'collapsed') return;
    expect(collapsed.lines).toHaveLength(6);
    expect(collapsed.lines[0]).toBe('Context 3');
    expect(collapsed.lines[5]).toBe('Context 8');
  });

  it('handles pure additions and pure removals', () => {
    const added = diffLines('', 'First line\nSecond line');
    expect(added.stats).toEqual({
      linesAdded: 2,
      linesRemoved: 0,
      wordsAdded: 4,
      wordsRemoved: 0,
      kind: 'added',
    });

    const removed = diffLines('Only line', '');
    expect(removed.stats).toEqual({
      linesAdded: 0,
      linesRemoved: 1,
      wordsAdded: 0,
      wordsRemoved: 2,
      kind: 'removed',
    });
  });

  it('flags identical strings ending in an ellipsis as truncated legacy excerpts', () => {
    const excerpt = `${'a '.repeat(70)}…`;
    const result = diffLines(excerpt, excerpt);
    expect(result.truncatedExcerptOnly).toBe(true);
    expect(result.stats.kind).toBe('unchanged');
  });
});

describe('computeDiffStats', () => {
  it('handles null values for added, removed, and empty transitions', () => {
    expect(computeDiffStats(null, null).kind).toBe('unchanged');
    expect(computeDiffStats(null, 'New brief')).toMatchObject({ kind: 'added', wordsAdded: 2 });
    expect(computeDiffStats('Old brief', null)).toMatchObject({
      kind: 'removed',
      wordsRemoved: 2,
    });
  });
});

describe('diffList', () => {
  it('preserves before order for equal and removed items followed by added items', () => {
    expect(diffList(['bug', 'backend', 'urgent'], ['backend', 'urgent', 'frontend'])).toEqual([
      { kind: 'removed', value: 'bug' },
      { kind: 'equal', value: 'backend' },
      { kind: 'equal', value: 'urgent' },
      { kind: 'added', value: 'frontend' },
    ]);
  });

  it('handles duplicates accurately', () => {
    expect(diffList(['a', 'a', 'b'], ['a', 'c'])).toEqual([
      { kind: 'equal', value: 'a' },
      { kind: 'removed', value: 'a' },
      { kind: 'removed', value: 'b' },
      { kind: 'added', value: 'c' },
    ]);
  });
});

describe('diffDocument', () => {
  it('emits inline blocks for light prose edits and preserves heading prefixes', () => {
    const before = '## Launch plan\nShip the beta on Tuesday morning.';
    const after = '## Launch plan v2\nShip the release on Friday morning.';
    const result = diffDocument(before, after);
    expect(result.stats).toEqual(diffLines(before, after).stats);

    const heading = result.blocks[0];
    expect(heading?.kind).toBe('inline');
    if (heading?.kind === 'inline') {
      expect(heading.headingPrefix).toBe('## ');
      expect(
        heading.tokens.some((token) => token.kind === 'added' && token.text.includes('v2')),
      ).toBe(true);
    }

    const prose = result.blocks[1];
    expect(prose?.kind).toBe('inline');
    if (prose?.kind === 'inline') {
      expect(
        prose.tokens.some((token) => token.kind === 'removed' && token.text.includes('beta')),
      ).toBe(true);
      expect(
        prose.tokens.some((token) => token.kind === 'added' && token.text.includes('release')),
      ).toBe(true);
    }
  });

  it('falls back to removed then added blocks when overlap drops below 30%', () => {
    const before = 'My existing notes from Monday standup';
    const after = 'Quarterly roadmap targets approved by leadership';
    const result = diffDocument(before, after);
    expect(result.blocks).toEqual([
      { kind: 'removed', lines: [before] },
      { kind: 'added', lines: [after] },
    ]);
  });

  it('keeps fenced code blocks as unified code lines, strips unchanged fences, and extracts language', () => {
    const before = [
      'Intro copy stays similar here.',
      '',
      '```ts',
      'const port = 3000;',
      '```',
      '',
      'Outro copy stays similar here.',
    ].join('\n');
    const after = [
      'Intro copy stays similar today.',
      '',
      '```ts',
      'const port = 4000;',
      '```',
      '',
      'Outro copy stays similar today.',
    ].join('\n');
    const result = diffDocument(before, after);
    expect(result.blocks.some((block) => block.kind === 'context')).toBe(false);
    expect(result.blocks[0]?.kind).toBe('inline');
    const code = result.blocks.find((block) => block.kind === 'code');
    expect(code?.kind).toBe('code');
    if (code?.kind !== 'code') return;
    expect(code.language).toBe('ts');
    expect(code.lines.some((line) => line.text.includes('```'))).toBe(false);
    expect(code.lines.some((line) => line.kind === 'removed' && line.text.includes('3000'))).toBe(
      true,
    );
    expect(code.lines.some((line) => line.kind === 'added' && line.text.includes('4000'))).toBe(
      true,
    );
  });

  it('groups adjacent changed words into single phrase tokens while staying lossless', () => {
    const before = 'Ship the beta to internal reviewers on Tuesday morning.';
    const after = 'Ship the release candidate to pilot customers on Friday morning.';
    const result = diffDocument(before, after);
    const prose = result.blocks[0];
    expect(prose?.kind).toBe('inline');
    if (prose?.kind !== 'inline') return;
    expect(
      prose.tokens
        .filter((token) => token.kind !== 'added')
        .map((token) => token.text)
        .join(''),
    ).toBe(before);
    expect(
      prose.tokens
        .filter((token) => token.kind !== 'removed')
        .map((token) => token.text)
        .join(''),
    ).toBe(after);
    expect(
      prose.tokens.some(
        (token) => token.kind === 'added' && token.text.trim() === 'release candidate',
      ),
    ).toBe(true);
    expect(
      prose.tokens.some(
        (token) => token.kind === 'removed' && token.text.trim() === 'internal reviewers',
      ),
    ).toBe(true);
    expect(
      prose.tokens.some(
        (token) => token.kind === 'added' && token.text.trim() === 'pilot customers',
      ),
    ).toBe(true);
  });

  it('collapses long unchanged runs to match diffLines', () => {
    const before = [
      'Start old line here',
      'Ctx 2',
      'Ctx 3',
      'Ctx 4',
      'Ctx 5',
      'Ctx 6',
      'Ctx 7',
      'End old line here',
    ].join('\n');
    const after = [
      'Start new line here',
      'Ctx 2',
      'Ctx 3',
      'Ctx 4',
      'Ctx 5',
      'Ctx 6',
      'Ctx 7',
      'End new line here',
    ].join('\n');
    const doc = diffDocument(before, after, { contextLines: 1 });
    const collapsed = doc.blocks.find((block) => block.kind === 'collapsed');
    expect(collapsed?.kind).toBe('collapsed');
    if (collapsed?.kind !== 'collapsed') return;
    expect(collapsed.lines).toHaveLength(4);
    expect(collapsed.lines[0]).toBe('Ctx 3');
    expect(collapsed.lines[3]).toBe('Ctx 6');
  });

  it('keeps pure additions and removals as clean blocks', () => {
    expect(diffDocument('', 'First\nSecond').blocks).toEqual([
      { kind: 'added', lines: ['First', 'Second'] },
    ]);
    expect(diffDocument('Only line', '').blocks).toEqual([
      { kind: 'removed', lines: ['Only line'] },
    ]);
    expect(diffDocument('', '').blocks).toEqual([]);
  });

  it('handles unchanged markdown with fenced code blocks, tilde fences, and mismatched headings', () => {
    const unchanged = ['Intro', '', '~~~', 'line one', '~~~', '', 'Outro'].join('\n');
    const same = diffDocument(unchanged, unchanged);
    expect(same.blocks.some((block) => block.kind === 'code')).toBe(true);
    expect(same.blocks.some((block) => block.kind === 'context')).toBe(true);

    const headingChange = diffDocument(
      ['# Alpha heading', '## First topic', 'Extra removed line'].join('\n'),
      ['## Alpha heading', '## Completely unrelated'].join('\n'),
    );
    expect(headingChange.blocks.some((block) => block.kind === 'removed')).toBe(true);
    expect(headingChange.blocks.some((block) => block.kind === 'added')).toBe(true);

    const extraAdded = diffDocument('Keep word here', 'Keep word now\nSecond added line');
    expect(extraAdded.blocks.some((block) => block.kind === 'inline')).toBe(true);
    expect(extraAdded.blocks.some((block) => block.kind === 'added')).toBe(true);

    const leadingWs = diffDocument('  old phrase  ', '  new phrase  ');
    expect(leadingWs.blocks[0]?.kind).toBe('inline');
  });

  it('covers empty inputs and multi-line low-overlap replacements in diffWords and diffLines', () => {
    expect(diffWords('', '')).toEqual([]);
    expect(diffLines('', '').hunks).toEqual([]);
    const multi = diffLines('alpha beta\ngamma delta\n', 'one two\nthree four\nfive six');
    expect(multi.stats.kind).toBe('changed');
    expect(multi.hunks.length).toBeGreaterThan(0);
  });
});
