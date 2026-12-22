/** Which Docket tasks a GitHub delivery says it finishes. */
import { describe, expect, it } from 'vitest';

import { finishedTaskIds, githubFinishedWork } from '../../src/github-finished-work';

const A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const B = '01BX5ZZKBKACTAV9WEVGEMMVRZ';
const link = (id: string): string => `https://docket.example/orgs/01ORG/tasks/${id}`;

describe('finishedTaskIds', () => {
  it.each([
    ['a trailer with an id', `Fix it\n\nDocket-Task: ${A}`],
    ['a trailer with a link', `Fix it\n\ndocket-task: ${link(A)}`],
    ['a closing word and a link', `Closes ${link(A)}.`],
    ['a closing word and a Markdown link', `This fixes [the bug](${link(A)})`],
    ['the same task twice', `Resolves ${link(A)}\n\nDocket-Task: ${A}`],
  ])('reads %s', (_name, text) => {
    expect(finishedTaskIds(text)).toEqual([A]);
  });

  it.each([
    ['a bare link', `See ${link(A)}`],
    ['a longer id', `Docket-Task: ${A}X`],
    ['a word that only ends like one', `Prefixes ${link(A)}`],
    ['a trailer inside a sentence', `Add a Docket-Task: ${A} line`],
  ])('ignores %s', (_name, text) => {
    expect(finishedTaskIds(text)).toEqual([]);
  });

  it('reads several tasks', () => {
    expect(finishedTaskIds(`Docket-Task: ${A}\nDocket-Task: ${B}`)).toEqual([A, B]);
  });
});

describe('githubFinishedWork', () => {
  const repository = { default_branch: 'main', full_name: 'acme/app' };
  const pull = (over: Record<string, unknown> = {}) => ({
    action: 'closed',
    repository,
    pull_request: {
      merged: true,
      base: { ref: 'main' },
      title: 'Ship it',
      body: `Docket-Task: ${A}`,
      html_url: 'https://github.com/acme/app/pull/1',
      ...over,
    },
  });

  it('reads a pull request merged into the default branch', () => {
    expect(githubFinishedWork(pull())).toEqual([
      { taskId: A, change: { title: 'Ship it', url: 'https://github.com/acme/app/pull/1' } },
    ]);
  });

  it.each([
    ['a pull request closed without merging', pull({ merged: false })],
    ['a merge into another branch', pull({ base: { ref: 'next' } })],
    ['an edit after the merge', { ...pull(), action: 'edited' }],
    ['a pull request with no body', pull({ body: null })],
    ['a body that is not an object', 'nope'],
  ])('finds nothing in %s', (_name, payload) => {
    expect(githubFinishedWork(payload)).toEqual([]);
  });

  it('reads the commits of a push to the default branch only', () => {
    const push = {
      ref: 'refs/heads/main',
      after: 'abc',
      repository,
      commits: [
        { message: `Fix login\n\nDocket-Task: ${A}`, url: 'https://github.com/acme/app/commit/1' },
        { message: `Docket-Task: ${A}`, url: 'https://github.com/acme/app/commit/2' },
        { message: 'Tidy', url: 'https://github.com/acme/app/commit/3' },
      ],
    };
    expect(githubFinishedWork(push)).toEqual([
      { taskId: A, change: { title: 'Fix login', url: 'https://github.com/acme/app/commit/1' } },
    ]);
    expect(githubFinishedWork({ ...push, ref: 'refs/heads/topic' })).toEqual([]);
  });
});
