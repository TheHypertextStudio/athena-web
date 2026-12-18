/** Application-owned copy for why a pasted `docket-import` block was rejected. */
import type { DocketImportIssue } from '@docket/work/chat-import-contract';

/** What a field needs, phrased as the fix rather than the fault. */
const FIELD_NEEDS: Readonly<Record<string, string>> = {
  id: 'needs a short id that no other item uses',
  kind: 'needs a kind: task or project',
  title: 'needs a title',
  description: 'has a description Docket can’t read',
  parent: 'has a parent Docket can’t read',
  due: 'needs its due date written as YYYY-MM-DD',
  estimateMinutes: 'needs its estimate as a whole number of minutes',
  labels: 'needs its labels as a list of short names',
  dependsOn: 'needs its dependencies as a list of item ids',
  format: 'needs the format line "docket-import/1"',
  items: 'needs a list of items',
  context: 'has a context Docket can’t read',
};

/** One rejection, split into the item it concerns and what that item needs. */
export interface ImportIssueParts {
  /** "Item 3", or "The answer" when the problem is not in one item. */
  readonly where: string;
  /** What to fix, as the end of a sentence that starts with {@link ImportIssueParts.where}. */
  readonly problem: string;
}

/**
 * Name the item an issue concerns and what it needs, in Docket's words.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns the item and the fix, safe to show the person.
 */
export function importIssueParts(issue: DocketImportIssue): ImportIssueParts {
  if (issue.kind === 'json') {
    return { where: 'The answer', problem: 'has a docket-import block that isn’t valid JSON' };
  }
  const [root, index, field] = issue.path;
  const where =
    root === 'items' && typeof index === 'number' ? `Item ${String(index + 1)}` : 'The answer';
  if (issue.kind === 'reference') return { where, problem: issue.message.replace(/\.$/, '') };
  const key = typeof field === 'string' ? field : typeof root === 'string' ? root : '';
  return { where, problem: FIELD_NEEDS[key] ?? 'has a field Docket can’t read' };
}

/**
 * One line naming the item and what it needs.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns copy safe to show the person.
 */
export function describeImportIssue(issue: DocketImportIssue): string {
  const { where, problem } = importIssueParts(issue);
  return `${where}: ${problem}.`;
}

/**
 * A message the person can paste back into the chatbot to get a corrected answer.
 *
 * @param issues - Every rejection, in item order.
 * @returns the request text.
 */
export function fixRequest(issues: readonly DocketImportIssue[]): string {
  const lines = issues.map((issue) => `- ${describeImportIssue(issue)}`);
  return [
    'Docket could not import your docket-import block. Please fix these and send the whole answer again, ending with the corrected block:',
    '',
    ...lines,
  ].join('\n');
}
