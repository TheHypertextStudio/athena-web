/**
 * `@docket/integrations` — the Docket tasks a GitHub delivery says it finishes.
 *
 * @remarks
 * A change finishes a task when it reaches the repository's default branch and its text says so,
 * in either form:
 *
 * - a commit trailer or line, `Docket-Task: <task id or link>`
 * - GitHub's closing words before a task link, such as `Closes https://…/tasks/<task id>`
 *
 * A bare link finishes nothing, because people link tasks for background. The link's host is not
 * checked: the id either names a task the caller may change or it does not.
 */
import { asRecord, str } from './json';

/** Merged pull request or pushed commit metadata for finished work. */
export interface FinishedWorkChange {
  readonly title: string;
  readonly url: string;
}

/** One task a landed change finishes, and the change that says so. */
export interface FinishedWork {
  readonly taskId: string;
  /** The merged pull request or pushed commit. */
  readonly change: FinishedWorkChange;
}

const TASK_ID = '[0-9A-HJKMNP-TV-Z]{26}';
const TASK_LINK = `https?://[^\\s<>()]+/tasks/(${TASK_ID})(?![0-9A-Z])`;
const TRAILER = new RegExp(
  `^[ \\t]*docket-task:[ \\t]*(?:<?${TASK_LINK}|(${TASK_ID})(?![0-9A-Z]))`,
  'gim',
);
const CLOSING = new RegExp(
  `\\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?[ \\t]+(?:\\[[^\\]\\n]*\\]\\()?<?${TASK_LINK}`,
  'gi',
);

/** The ids of the tasks `text` says it finishes, in order, without repeats. */
export function finishedTaskIds(text: string): string[] {
  const ids = [TRAILER, CLOSING].flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => (match[1] ?? match[2] ?? '').toUpperCase()),
  );
  return [...new Set(ids)];
}

/** Pair each task a change finishes with that change. */
function finishedBy(text: string, title: string, url: string | undefined): FinishedWork[] {
  if (!url) return [];
  return finishedTaskIds(text).map((taskId) => ({ taskId, change: { title, url } }));
}

/** A merged pull request, when it merged into the default branch. */
function finishedByPull(body: Record<string, unknown>): FinishedWork[] {
  const pull = asRecord(body['pull_request']);
  const base = asRecord(pull?.['base']);
  const defaultBranch = str(asRecord(body['repository']), 'default_branch');
  if (str(body, 'action') !== 'closed' || pull?.['merged'] !== true) return [];
  if (!defaultBranch || str(base, 'ref') !== defaultBranch) return [];
  const title = str(pull, 'title') ?? 'Pull request';
  return finishedBy(`${title}\n${str(pull, 'body') ?? ''}`, title, str(pull, 'html_url'));
}

/** The commits of a push to the default branch. */
function finishedByPush(body: Record<string, unknown>): FinishedWork[] {
  const defaultBranch = str(asRecord(body['repository']), 'default_branch');
  if (!defaultBranch || str(body, 'ref') !== `refs/heads/${defaultBranch}`) return [];
  const commits = Array.isArray(body['commits']) ? (body['commits'] as unknown[]) : [];
  return commits.flatMap((value) => {
    const commit = asRecord(value);
    const message = str(commit, 'message') ?? '';
    return finishedBy(message, message.split('\n')[0] ?? 'Commit', str(commit, 'url'));
  });
}

/**
 * The Docket tasks a GitHub App delivery finishes.
 *
 * @param payload - The verified webhook body of a `pull_request` or `push` event.
 * @returns one entry per task; empty when the change has not landed or names no task.
 */
export function githubFinishedWork(payload: unknown): FinishedWork[] {
  const body = asRecord(payload);
  if (!body) return [];
  const found = [...finishedByPull(body), ...finishedByPush(body)];
  const first = new Map<string, FinishedWork>();
  for (const work of found) if (!first.has(work.taskId)) first.set(work.taskId, work);
  return [...first.values()];
}
