/**
 * Application-owned copy for the fix request: why Docket could not read a pasted `docket-import`
 * block, in lines the chatbot can act on. Docket repairs a block it can read, so this covers an
 * export it cannot, such as one that is cut off.
 */
import type { DocketImportIssue, DocketImportRule } from '@docket/work/chat-import-contract';

/** What a field needs, phrased as the fix rather than the fault. */
const FIELD_NEEDS: Readonly<Record<string, string>> = {
  id: 'needs a short id that no other item uses',
  kind: 'needs a kind: task or project',
  title: 'needs a title',
  description: 'has a description Docket can’t read',
  parent: 'has a parent Docket can’t read',
  due: 'the due date must be written as YYYY-MM-DD',
  estimateMinutes: 'the estimate must be a whole number of minutes',
  labels: 'labels must be a list of short names',
  dependsOn: 'dependencies must be a list of item ids',
  format: 'needs the format line "docket-import/1"',
  items: 'needs a list of items',
  context: 'has a context Docket can’t read',
};

/** What breaking each cross-item rule means for the chatbot, given the item id it concerns. */
const RULE_COPY: Readonly<Record<DocketImportRule, (ref: string) => string>> = {
  'repeated-id': (ref) => `another item also uses the id "${ref}"`,
  'project-parent': () => 'a project cannot have a parent',
  'parent-not-project': (ref) => `the parent "${ref}" is not a project in this import`,
  'unknown-dependency': (ref) => `the dependency "${ref}" does not match any item id`,
  'self-dependency': () => 'an item cannot list the same item as a dependency',
  'dependency-kind': (ref) =>
    `"${ref}" is a different kind of item and cannot be a dependency here`,
  'dependency-cycle': () => 'the dependencies form a loop back to this item',
};

/** What a reference issue without a rule code needs, by the field it sits under. */
const REFERENCE_NEEDS: Readonly<Record<string, string>> = {
  id: 'uses the same id as another item',
  parent: 'has a parent that is not a project in this import',
  dependsOn: 'depends on an item that is not in this import',
};

const UNKNOWN_REFERENCE = 'links to other items in a way Docket can’t use';

/** The field an issue sits under: the item field for item issues, else the top-level field. */
function fieldOf(issue: DocketImportIssue): string {
  const [root, , field] = issue.path;
  if (typeof field === 'string') return field;
  return typeof root === 'string' ? root : '';
}

/** How the chatbot finds the item again: its id with its title, else its place in the list. */
function chatbotName(issue: DocketImportIssue): string {
  const [root, index] = issue.path;
  const position = root === 'items' && typeof index === 'number' ? String(index + 1) : null;
  const id = issue.item?.id ? `"${issue.item.id}"` : position;
  if (!id) return 'The block';
  return issue.item?.title ? `Item ${id} (${issue.item.title})` : `Item ${id}`;
}

/** What a shape or reference issue without a rule code needs, by its field. */
function fieldNeeds(issue: DocketImportIssue): string {
  const field = fieldOf(issue);
  if (issue.kind === 'reference') return REFERENCE_NEEDS[field] ?? UNKNOWN_REFERENCE;
  return FIELD_NEEDS[field] ?? 'has a field Docket can’t read';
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
      : fieldNeeds(issue);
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
