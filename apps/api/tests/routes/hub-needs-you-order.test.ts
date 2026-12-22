/** The order of the Needs you queue, and how each item reads to whoever is asked for context. */
import { describe, expect, it } from 'vitest';

import type { HubNeedsYouItem } from '../../src/contracts/hub-decisions';
import { compareNeedsYou } from '../../src/routes/hub-needs-you';
import { describeNeedsYouItem } from '../../src/services/needs-you/requests';

type Of<K extends HubNeedsYouItem['kind']> = Extract<HubNeedsYouItem, { kind: K }>;

const EARLY = '2026-12-22T08:00:00.000Z';
const LATE = '2026-12-22T09:00:00.000Z';
const TASK = { id: 'task-1', organizationId: 'org-1', title: 'Email the venue' };
const AGENT = { actorId: 'actor-1', name: 'Claude Code', spawnLabel: null };

/** Only the fields ordering and wording read; the contract's own tests cover the rest. */
function question(id: string, timeSensitive: boolean, expiresAt: string, requestedAt = EARLY) {
  return {
    kind: 'question',
    requestedAt,
    question: {
      id,
      timeSensitive,
      expiresAt,
      task: TASK,
      question: 'Which date?',
      actionSummary: 'Ask the venue for a date.',
    },
  } as unknown as Of<'question'>;
}

function review(claimId: string, requestedAt = EARLY, summary: string | null = 'Sent it.') {
  return {
    kind: 'review',
    claimId,
    requestedAt,
    summary,
    task: TASK,
    agent: AGENT,
  } as unknown as Of<'review'>;
}

function decision(proposalGroupId: string, summaries: readonly string[], task: unknown = null) {
  return {
    kind: 'decision',
    proposalGroupId,
    requestedAt: EARLY,
    task,
    agent: AGENT,
    items: summaries.map((summary) => ({ summary })),
    rationale: 'The lease ends Friday.',
  } as unknown as Of<'decision'>;
}

function contextRequest(requestId: string) {
  return { kind: 'context_request', requestId, requestedAt: EARLY } as unknown as HubNeedsYouItem;
}

describe('compareNeedsYou', () => {
  it('puts the question that runs out first ahead of everything', () => {
    const soon = question('soon', true, EARLY, LATE);
    const later = question('later', true, LATE, EARLY);
    const calm = question('calm', false, EARLY, EARLY);

    expect([calm, review('waiting'), later, soon].sort(compareNeedsYou).slice(0, 2)).toEqual([
      soon,
      later,
    ]);
  });

  it('puts what has waited longest first when nothing is time-sensitive', () => {
    const older = review('b', EARLY);
    const newer = review('a', LATE);
    expect([newer, older].sort(compareNeedsYou)).toEqual([older, newer]);
  });

  it('keeps one order for items of every kind that arrived together', () => {
    const items = [
      contextRequest('d'),
      review('c'),
      question('b', false, LATE),
      decision('a', ['Pay it']),
    ];
    const sorted = [...items].reverse().sort(compareNeedsYou);
    expect(sorted).toEqual([...items].sort(compareNeedsYou));
    expect(sorted.map((item) => item.kind)).toEqual([
      'decision',
      'question',
      'review',
      'context_request',
    ]);
  });

  it('orders questions with one deadline by how long they have waited', () => {
    const first = question('b', true, LATE, EARLY);
    const second = question('a', true, LATE, LATE);
    expect([second, first].sort(compareNeedsYou)).toEqual([first, second]);
  });
});

describe('describeNeedsYouItem', () => {
  it('names the task and what the agent did or asked', () => {
    expect(describeNeedsYouItem(review('a'))).toEqual({
      title: 'Email the venue',
      detail: 'Sent it.',
    });
    expect(describeNeedsYouItem(review('a', EARLY, null)).detail).toBe('');
    const blocked = {
      ...review('a'),
      kind: 'blocked',
      reason: 'Which date?',
    } as unknown as Of<'blocked'>;
    expect(describeNeedsYouItem(blocked).detail).toBe('Which date?\n\nSent it.');
  });

  it('lists several actions, and falls back to a title it has', () => {
    expect(describeNeedsYouItem(decision('a', ['Pay it', 'File it'], TASK))).toEqual({
      title: 'Email the venue',
      detail: '- Pay it\n- File it\n\nThe lease ends Friday.',
    });
    expect(describeNeedsYouItem(decision('a', ['Pay it'])).title).toBe('Pay it');
    expect(describeNeedsYouItem(decision('a', [])).title).toBe('Claude Code');
  });
});
