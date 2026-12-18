'use client';

/**
 * The review bodies of the Import from a chatbot dialog: what a pasted reply turned out to be.
 *
 * @remarks
 * A valid export is previewed by title before it opens as a draft plan. A refused export lists what
 * each item needs, by the item's title. Text with no export is most often part of the conversation
 * itself, which can hold anything, so nothing is sent until the person chooses to have Athena read
 * it.
 */
import {
  CHAT_IMPORT_PROSE_READ_LIMIT,
  type DocketImport,
  type DocketImportIssue,
  type DocketImportItem,
} from '@docket/work/chat-import-contract';
import { DialogBody, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { formatCalendarDate } from '@/lib/format-date';

import { importIssueParts } from './describe-issue';

/** Where a valid export's tasks without a project land; matches the draft the API builds. */
const LOOSE_TASKS_TITLE = 'Tasks from chat';

/** One project of the preview, or the tasks the chatbot left outside any project. */
interface PreviewGroup {
  readonly key: string;
  readonly title: string;
  readonly tasks: readonly DocketImportItem[];
}

/** Projects in the order the chatbot wrote them, each with its tasks, then the loose tasks. */
function previewGroups(items: readonly DocketImportItem[]): readonly PreviewGroup[] {
  const tasks = items.filter((item) => item.kind === 'task');
  const groups: PreviewGroup[] = items
    .filter((item) => item.kind === 'project')
    .map((project) => ({
      key: `project:${project.id}`,
      title: project.title,
      tasks: tasks.filter((task) => task.parent === project.id),
    }));
  const loose = tasks.filter((task) => task.parent === undefined);
  return loose.length === 0
    ? groups
    : [...groups, { key: 'loose', title: LOOSE_TASKS_TITLE, tasks: loose }];
}

/** "1 project", "3 tasks", or null for none. */
function count(n: number, noun: string): string | null {
  if (n === 0) return null;
  return `${String(n)} ${noun}${n === 1 ? '' : 's'}`;
}

/** What the export holds, in one sentence. */
function summaryLine(value: DocketImport): string {
  const projects = value.items.filter((item) => item.kind === 'project').length;
  const counts = [count(projects, 'project'), count(value.items.length - projects, 'task')]
    .filter((part): part is string => part !== null)
    .join(' and ');
  const notes = value.context?.trim() ? ' The chatbot’s notes become the plan’s description.' : '';
  return `${counts}.${notes}`;
}

/** Props for {@link ExportPreview}. */
interface ExportPreviewProps {
  readonly value: DocketImport;
}

/** Review of a valid export: every project and task by its full title, with due dates. */
export function ExportPreview({ value }: ExportPreviewProps): JSX.Element {
  return (
    <DialogBody>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Text as="h3" token="title-medium">
            {value.title ?? 'Imported from chat'}
          </Text>
          <Text as="p" token="body-medium" tone="muted">
            {summaryLine(value)}
          </Text>
        </div>
        <ul
          aria-label="What the chatbot found"
          className="flex flex-col gap-0.5 overflow-hidden rounded-xl"
        >
          {previewGroups(value.items).map((group) => (
            <li key={group.key} className="bg-surface-container flex flex-col gap-2 px-4 py-3">
              <Text as="h4" token="title-small">
                {group.title}
              </Text>
              {group.tasks.length > 0 ? <TaskList tasks={group.tasks} /> : null}
            </li>
          ))}
        </ul>
      </div>
    </DialogBody>
  );
}

/** Props for {@link TaskList}. */
interface TaskListProps {
  readonly tasks: readonly DocketImportItem[];
}

/** One group's tasks, titles wrapped in full and due dates at the end of the line. */
function TaskList({ tasks }: TaskListProps): JSX.Element {
  return (
    <ul className="flex flex-col gap-1.5">
      {tasks.map((task) => {
        const due = formatCalendarDate(task.due, { month: 'short', day: 'numeric' });
        return (
          <li key={task.id} className="flex items-baseline justify-between gap-3">
            <Text token="body-medium">{task.title}</Text>
            {due ? (
              <Text token="body-small" tone="muted" className="shrink-0">
                Due {due}
              </Text>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Problems that share an item, so each item is named once. */
function groupByItem(issues: readonly DocketImportIssue[]): readonly {
  readonly key: string;
  readonly where: string;
  readonly problems: readonly string[];
}[] {
  const groups = new Map<string, { where: string; problems: string[] }>();
  for (const issue of issues) {
    const { where, problem } = importIssueParts(issue);
    const sentence = `${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`;
    const [root, index] = issue.path;
    const key = root === 'items' && typeof index === 'number' ? `item-${String(index)}` : 'reply';
    const group = groups.get(key) ?? { where, problems: [] };
    group.problems.push(sentence);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => ({ key, ...group }));
}

/** Props for {@link ProblemsList}. */
interface ProblemsListProps {
  readonly issues: readonly DocketImportIssue[];
}

/** Review of a refused export: what each item needs, by its title, in item order. */
export function ProblemsList({ issues }: ProblemsListProps): JSX.Element {
  return (
    <DialogBody>
      <ul
        aria-label="Problems in the reply"
        className="flex flex-col gap-0.5 overflow-hidden rounded-xl"
      >
        {groupByItem(issues).map((group) => (
          <li key={group.key} className="bg-surface-container flex flex-col gap-1 px-4 py-3">
            <Text token="title-small">{group.where}</Text>
            {group.problems.map((problem) => (
              <Text key={problem} token="body-medium" tone="muted">
                {problem}
              </Text>
            ))}
          </li>
        ))}
      </ul>
    </DialogBody>
  );
}

/** Props for {@link ProseNotice}. */
interface ProseNoticeProps {
  /** How many characters were pasted. */
  readonly length: number;
}

/** Review of text with no export: the two ways on, and what Athena would do with the text. */
export function ProseNotice({ length }: ProseNoticeProps): JSX.Element {
  const limit =
    length > CHAT_IMPORT_PROSE_READ_LIMIT
      ? ` Athena reads only the first ${CHAT_IMPORT_PROSE_READ_LIMIT.toLocaleString('en-US')} characters.`
      : '';
  return (
    <DialogBody>
      <div className="flex flex-col gap-3">
        <Text as="p" token="body-medium">
          Copy the prompt again and send it in the same chat. The chatbot’s answer ends with the
          export Docket reads.
        </Text>
        <Text as="p" token="body-medium">
          {`Or have Athena draft one task from what you pasted. Docket doesn’t keep the pasted text, and nothing is created until you commit the draft.${limit}`}
        </Text>
      </div>
    </DialogBody>
  );
}
