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

/** What a broken cross-item reference needs, said without the reply's internal ids. */
const REFERENCE_NEEDS: Readonly<Record<string, string>> = {
  id: 'uses the same id as another item',
  parent: 'has a parent that isn’t a project in this reply',
  dependsOn: 'depends on an item Docket can’t link it to',
};

/** One rejection, split into the item it concerns and what that item needs. */
export interface ImportIssueParts {
  /**
   * The item by its title ("Import the volunteer mailing list"), "Untitled task" when it has none,
   * or "The reply" when the problem is not in one item.
   */
  readonly where: string;
  /** What to fix, as the end of a sentence that starts with {@link ImportIssueParts.where}. */
  readonly problem: string;
}

/** What a person calls the item: its title, else what kind of untitled thing it is. */
function itemName(issue: DocketImportIssue): string {
  if (!issue.item) return 'The reply';
  if (issue.item.title) return issue.item.title;
  return issue.item.kind === 'project' ? 'Untitled project' : 'Untitled task';
}

/** How the chatbot finds the item again: its id, with its title when it has one. */
function chatbotName(issue: DocketImportIssue): string {
  const [root, index] = issue.path;
  const position = root === 'items' && typeof index === 'number' ? index + 1 : null;
  const id = issue.item?.id ? `"${issue.item.id}"` : position ? `number ${String(position)}` : null;
  if (!id) return 'The block';
  return issue.item?.title ? `Item ${id} (${issue.item.title})` : `Item ${id}`;
}

/**
 * Name the item an issue concerns and what it needs, in Docket's words.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns the item and the fix, safe to show the person.
 */
export function importIssueParts(issue: DocketImportIssue): ImportIssueParts {
  if (issue.kind === 'json') {
    return { where: 'The reply', problem: 'has a docket-import block that isn’t valid JSON' };
  }
  const [root, , field] = issue.path;
  const where = itemName(issue);
  const key = typeof field === 'string' ? field : typeof root === 'string' ? root : '';
  if (issue.kind === 'reference') {
    return {
      where,
      problem: REFERENCE_NEEDS[key] ?? 'links to other items in a way Docket can’t use',
    };
  }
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
  const lines = issues.map(
    (issue) =>
      `- ${chatbotName(issue)}: ${
        issue.kind === 'reference'
          ? issue.message.replace(/\.$/, '')
          : importIssueParts(issue).problem
      }.`,
  );
  return [
    'Docket could not import your docket-import block. Please fix these and send the whole answer again, ending with the corrected block:',
    '',
    ...lines,
  ].join('\n');
}
