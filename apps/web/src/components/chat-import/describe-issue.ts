/** Application-owned copy for why a pasted `docket-import` block was rejected. */
import type { DocketImportIssue } from '@docket/work/chat-import-contract';

const FIELD_NAMES: Readonly<Record<string, string>> = {
  id: 'id',
  kind: 'kind',
  title: 'title',
  description: 'description',
  parent: 'parent',
  due: 'due date',
  estimateMinutes: 'estimate',
  labels: 'labels',
  dependsOn: 'dependencies',
  format: 'format',
  items: 'items',
  context: 'context',
};

/**
 * One line naming the item and field an issue concerns, in Docket's words.
 *
 * @param issue - A rejection from `parseDocketImport`.
 * @returns copy safe to show the person.
 */
export function describeImportIssue(issue: DocketImportIssue): string {
  if (issue.kind === 'json') {
    return 'The docket-import block is not valid JSON. Ask the chatbot to answer again.';
  }
  const [root, index, field] = issue.path;
  const where =
    root === 'items' && typeof index === 'number' ? `Item ${String(index + 1)}` : 'The block';
  if (issue.kind === 'reference') return `${where}: ${issue.message}`;
  const name =
    typeof field === 'string'
      ? FIELD_NAMES[field]
      : typeof root === 'string'
        ? FIELD_NAMES[root]
        : undefined;
  return `${where}: ${name ? `the ${name}` : 'a field'} is missing or not in the expected form.`;
}
