/** Application-owned copy for why a pasted `docket-import` block was rejected. */
import type { DocketImportIssue, DocketImportRule } from '@docket/work/chat-import-contract';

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

/** What breaking each cross-item rule means, given the item id the rule concerns. */
const RULE_COPY: Readonly<Record<DocketImportRule, (ref: string) => string>> = {
  'repeated-id': (ref) => `another item also uses the id "${ref}".`,
  'project-parent': () => 'a project cannot have a parent.',
  'parent-not-project': (ref) => `its parent "${ref}" is not a project in this import.`,
  'unknown-dependency': (ref) => `no item has the id "${ref}" it depends on.`,
  'self-dependency': () => 'an item cannot depend on itself.',
  'dependency-kind': (ref) => `"${ref}" is a different kind of item, so it cannot depend on it.`,
  'dependency-cycle': () => 'its dependencies loop back to it.',
};

/** Copy for a cross-item rule, or a general line when the rule is unknown. */
function describeReference(issue: DocketImportIssue): string {
  if (!issue.rule) return 'one of its references does not match an item in this import.';
  return RULE_COPY[issue.rule](issue.ref ?? '');
}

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
  if (issue.kind === 'reference') return `${where}: ${describeReference(issue)}`;
  const name =
    typeof field === 'string'
      ? FIELD_NAMES[field]
      : typeof root === 'string'
        ? FIELD_NAMES[root]
        : undefined;
  return `${where}: ${name ? `the ${name}` : 'a field'} is missing or not in the expected form.`;
}
