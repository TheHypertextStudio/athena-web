import type {
  ExpansionDependency,
  ExpansionPropertyPatch,
  ExpansionSubtask,
  TaskExpansionCandidate,
  TaskExpansionInput,
  TaskExpansionResult,
} from './contracts';

interface DependencyValidationContext {
  readonly taskId: string;
  readonly description: string | null;
  readonly known: ReadonlySet<string>;
  readonly titles: ReadonlyMap<string, string>;
}

/**
 * Apply task-expansion safety rules at the model boundary.
 *
 * @param input - The authored task, explicit selections, and available context.
 * @param candidate - The untrusted expansion proposal produced by the model.
 * @returns The constrained expansion with unsupported URLs, subtasks, and edges removed.
 */
export function constrainTaskExpansion(
  input: TaskExpansionInput,
  candidate: TaskExpansionCandidate,
): TaskExpansionResult {
  const allowedUrls = allowedResourceUrls(input);
  const resourceUrls = safeResourceUrls(allowedUrls, candidate.resourceUrls);
  let description = removeUnresolvedUrls(candidate.description.trim(), allowedUrls);
  description = appendMissing(description, input.description?.trim());
  description = appendMissing(description, input.templateDescription?.trim());
  description = addResourceUrls(description, resourceUrls);

  const known = new Set(input.availableTasks.map((task) => task.id));
  const relatedTaskIds = [...new Set(candidate.relatedTaskIds ?? [])].filter(
    (taskId) => taskId !== input.taskId && known.has(taskId),
  );

  return {
    description,
    patch: missingOnly(input, candidate.patch),
    subtasks: validSubtasks(input, candidate.subtasks),
    dependencies: validDependencies(input, candidate.dependencies),
    relatedTaskIds,
    resourceUrls,
  };
}

const NON_MEANINGFUL_TITLE_WORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

function appendMissing(description: string, segment: string | null | undefined): string {
  const normalized = segment?.trim();
  if (!normalized || description.includes(normalized)) return description;
  return description.trim() ? `${description.trim()}\n\n${normalized}` : normalized;
}

function canonicalWebUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function urlsInDescription(value: string | null | undefined): Set<string> {
  const urls = new Set<string>();
  for (const match of value?.matchAll(/https?:\/\/[^\s)<>{}\]]+/g) ?? []) {
    const url = canonicalWebUrl(match[0]);
    if (url) urls.add(url);
  }
  return urls;
}

function allowedResourceUrls(input: TaskExpansionInput): Set<string> {
  const allowed = urlsInDescription(input.description);
  for (const resource of input.resources ?? []) {
    const url = resource.url === null ? null : canonicalWebUrl(resource.url);
    if (url) allowed.add(url);
  }
  return allowed;
}

function safeResourceUrls(
  allowed: ReadonlySet<string>,
  urls: readonly string[] | undefined,
): string[] {
  const seen = new Set<string>();
  for (const url of urls ?? []) {
    const canonical = canonicalWebUrl(url);
    if (canonical && allowed.has(canonical)) seen.add(canonical);
  }
  return [...seen];
}

function removeUnresolvedUrls(description: string, allowed: ReadonlySet<string>): string {
  return description.replace(/https?:\/\/[^\s)<>{}\]]+/g, (raw) => {
    const url = canonicalWebUrl(raw);
    return url && allowed.has(url) ? raw : '';
  });
}

function addResourceUrls(description: string, urls: readonly string[]): string {
  return urls.reduce(
    (current, url) =>
      current.includes(url) ? current : appendMissing(current, `[Resource](${url})`),
    description,
  );
}

function isUnset(value: unknown): boolean {
  return value === undefined || value === null;
}

function resolveLabelIds(
  input: TaskExpansionInput,
  patch: ExpansionPropertyPatch | undefined,
): string[] | undefined {
  const labelIds = input.templateDefaults?.labelIds ?? patch?.labelIds;
  return labelIds === undefined ? undefined : [...labelIds];
}

function optionalField<K extends keyof ExpansionPropertyPatch>(
  key: K,
  explicitValue: unknown,
  value: ExpansionPropertyPatch[K],
): Partial<ExpansionPropertyPatch> {
  return isUnset(explicitValue) ? { [key]: value } : {};
}

/** Omit inferences for values a person already chose. */
function missingOnly(
  input: TaskExpansionInput,
  patch: ExpansionPropertyPatch | undefined,
): ExpansionPropertyPatch {
  const { explicit, templateDefaults: defaults } = input;
  return {
    ...(explicit.priority === undefined ? { priority: patch?.priority ?? defaults?.priority } : {}),
    ...optionalField('assigneeId', explicit.assigneeId, patch?.assigneeId),
    ...optionalField('projectId', explicit.projectId, patch?.projectId),
    ...optionalField('dueDate', explicit.dueDate, patch?.dueDate),
    ...optionalField('startDate', explicit.startDate, patch?.startDate),
    ...optionalField('estimateMinutes', explicit.estimateMinutes, patch?.estimateMinutes),
    ...(explicit.labelIds === undefined ? { labelIds: resolveLabelIds(input, patch) } : {}),
  };
}

function meaningfulWords(value: string): string[] {
  return (
    value
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((word) => word.length > 1 && !NON_MEANINGFUL_TITLE_WORDS.has(word)) ?? []
  );
}

/** Match a quote against the exact text the person saved rather than model-supplied Markdown. */
function authoredExcerpt(description: string | null, evidence: unknown): string | null {
  if (typeof evidence !== 'string') return null;
  const excerpt = evidence.trim();
  return excerpt && description?.includes(excerpt) ? excerpt : null;
}

function evidenceNamesOutcome(evidence: string, title: string): boolean {
  const evidenceWords = new Set(meaningfulWords(evidence));
  const words = meaningfulWords(title);
  return words.length > 0 && words.every((word) => evidenceWords.has(word));
}

function validSubtasks(
  input: TaskExpansionInput,
  subtasks: readonly ExpansionSubtask[] | undefined,
): ExpansionSubtask[] {
  const seen = new Set<string>();
  const valid: ExpansionSubtask[] = [];
  for (const subtask of subtasks ?? []) {
    const title = subtask.title.trim();
    const description = subtask.description?.trim();
    const evidence = authoredExcerpt(input.description, subtask.evidence);
    if (!title || !evidence || !evidenceNamesOutcome(evidence, title) || seen.has(title)) continue;
    seen.add(title);
    valid.push({ title, ...(description ? { description } : {}), evidence });
  }
  return valid;
}

function taskTitleById(input: TaskExpansionInput): Map<string, string> {
  return new Map<string, string>([
    [input.taskId, input.title],
    ...input.availableTasks.map((task): [string, string] => [task.id, task.title]),
  ]);
}

function evidenceStatesBlocking(evidence: string): boolean {
  return (
    /\b(?:block(?:ed|ing|s)?|wait(?:ing|s)?|depend(?:s|ed|ency|ent)?|until)\b/i.test(evidence) ||
    /\b(?:must|cannot|can't|only)\b[^.\n]{0,80}\b(?:before|after)\b/i.test(evidence)
  );
}

function evidenceNamesDependencyEndpoints(
  evidence: string,
  blockingTitle: string | undefined,
  blockedTitle: string | undefined,
): boolean {
  if (!blockingTitle || !blockedTitle) return false;
  const normalizedEvidence = evidence.replace(/\s+/g, ' ').toLocaleLowerCase();
  return [blockingTitle, blockedTitle].every((title) =>
    normalizedEvidence.includes(title.trim().replace(/\s+/g, ' ').toLocaleLowerCase()),
  );
}

function isValidDependency(
  dependency: ExpansionDependency,
  evidence: string | null,
  context: DependencyValidationContext,
): evidence is string {
  const { blockingTaskId, blockedTaskId } = dependency;
  if (blockingTaskId === blockedTaskId) return false;
  if (!context.known.has(blockingTaskId) || !context.known.has(blockedTaskId)) return false;
  if (blockingTaskId !== context.taskId && blockedTaskId !== context.taskId) return false;
  if (!evidence || !evidenceStatesBlocking(evidence)) return false;
  return evidenceNamesDependencyEndpoints(
    evidence,
    context.titles.get(blockingTaskId),
    context.titles.get(blockedTaskId),
  );
}

function validDependencies(
  input: TaskExpansionInput,
  dependencies: readonly ExpansionDependency[] | undefined,
): ExpansionDependency[] {
  const context: DependencyValidationContext = {
    taskId: input.taskId,
    description: input.description,
    known: new Set([input.taskId, ...input.availableTasks.map((task) => task.id)]),
    titles: taskTitleById(input),
  };
  const seen = new Set<string>();
  const valid: ExpansionDependency[] = [];
  for (const dependency of dependencies ?? []) {
    const key = `${dependency.blockingTaskId}:${dependency.blockedTaskId}`;
    const evidence = authoredExcerpt(context.description, dependency.evidence);
    if (seen.has(key) || !isValidDependency(dependency, evidence, context)) continue;
    seen.add(key);
    valid.push({ ...dependency, evidence });
  }
  return valid;
}
