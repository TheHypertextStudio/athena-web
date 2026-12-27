import { describe, expect, it } from 'vitest';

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
