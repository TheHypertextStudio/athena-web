/** Application-owned copy for why a pasted `docket-import` block was rejected. */
import type { DocketImportIssue, DocketImportRule } from '@docket/work/chat-import-contract';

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

/**
 * What breaking each cross-item rule means for the person. The preview shows items by title, so
 * this copy never names the reply's internal ids.
 */
const RULE_NEEDS: Readonly<Record<DocketImportRule, string>> = {
  'repeated-id': 'uses the same id as another item',
  'project-parent': 'is a project, so it can’t have a parent',
  'parent-not-project': 'has a parent that isn’t a project in this reply',
  'unknown-dependency': 'depends on an item that isn’t in this reply',
  'self-dependency': 'depends on itself',
  'dependency-kind': 'depends on a different kind of item',
  'dependency-cycle': 'is part of a dependency loop',
};

/** What breaking each cross-item rule means for the chatbot, given the item id it concerns. */
const RULE_COPY: Readonly<Record<DocketImportRule, (ref: string) => string>> = {
  'repeated-id': (ref) => `another item also uses the id "${ref}"`,
  'project-parent': () => 'a project cannot have a parent',
  'parent-not-project': (ref) => `its parent "${ref}" is not a project in this import`,
  'unknown-dependency': (ref) => `no item has the id "${ref}" it depends on`,
  'self-dependency': () => 'an item cannot depend on itself',
  'dependency-kind': (ref) => `"${ref}" is a different kind of item, so it cannot depend on it`,
  'dependency-cycle': () => 'its dependencies loop back to it',
};

/** What a reference issue without a rule code needs, by the field it sits under. */
const REFERENCE_NEEDS: Readonly<Record<string, string>> = {
  id: 'uses the same id as another item',
  parent: 'has a parent that isn’t a project in this reply',
  dependsOn: 'depends on an item that isn’t in this reply',
};

const UNKNOWN_REFERENCE = 'links to other items in a way Docket can’t use';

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

/** The field an issue sits under: the item field for item issues, else the top-level field. */
function fieldOf(issue: DocketImportIssue): string {
  const [root, , field] = issue.path;
  if (typeof field === 'string') return field;
  return typeof root === 'string' ? root : '';
}

/** What a person calls the item: its title, else what kind of untitled thing it is. */
function itemName(issue: DocketImportIssue): string {
  if (!issue.item) return 'The reply';
  if (issue.item.title) return issue.item.title;
  return issue.item.kind === 'project' ? 'Untitled project' : 'Untitled task';
}

/** How the chatbot finds the item again: its id with its title, else its place in the list. */
function chatbotName(issue: DocketImportIssue): string {
  const [root, index] = issue.path;
  const position = root === 'items' && typeof index === 'number' ? String(index + 1) : null;
  const id = issue.item?.id ? `"${issue.item.id}"` : position;
  if (!id) return 'The block';
  return issue.item?.title ? `Item ${id} (${issue.item.title})` : `Item ${id}`;
}

/**
 * Name the item an issue concerns and what it needs, in Docket's words, for the person.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns the item and the fix, safe to show the person.
 */
export function importIssueParts(issue: DocketImportIssue): ImportIssueParts {
  if (issue.kind === 'json') {
    return { where: 'The reply', problem: 'has a docket-import block that isn’t valid JSON' };
  }
  const where = itemName(issue);
  const field = fieldOf(issue);
  if (issue.kind === 'reference') {
    const problem = issue.rule
      ? RULE_NEEDS[issue.rule]
      : (REFERENCE_NEEDS[field] ?? UNKNOWN_REFERENCE);
    return { where, problem };
  }
  return { where, problem: FIELD_NEEDS[field] ?? 'has a field Docket can’t read' };
}

/**
 * One line for the chatbot naming the item, by its id and title, and what it needs.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns copy written by Docket, never the validator's message.
 */
export function describeImportIssue(issue: DocketImportIssue): string {
  if (issue.kind === 'json') return 'The docket-import block is not valid JSON.';
  const problem =
    issue.kind === 'reference' && issue.rule
      ? RULE_COPY[issue.rule](issue.ref ?? '')
      : importIssueParts(issue).problem;
  return `${chatbotName(issue)}: ${problem}.`;
}

/**
 * A message the person can paste back into the chatbot to get a corrected answer.
 *
 * @param issues - Every rejection, in item order.
 * @returns the request text.
 */
export function fixRequest(issues: readonly DocketImportIssue[]): string {
  return [
    'Docket could not import your docket-import block. Please fix these and send the whole answer again, ending with the corrected block:',
    '',
    ...issues.map((issue) => `- ${describeImportIssue(issue)}`),
  ].join('\n');
}
