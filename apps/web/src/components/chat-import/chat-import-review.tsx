'use client';

/**
 * The body of the Import from a chatbot dialog for an export with mistakes.
 *
 * @remarks
 * A valid export never shows here: it opens straight on the planning canvas. A refused export is
 * shown as the plan it would become, in Docket's own entity rows: the initiative, each project
 * with its tasks one step in beneath it, and the loose tasks under "Tasks from chat", where the
 * import would put them. What an item needs sits on that item's row, so the person sees which part of the plan
 * each mistake is in. Problems with the export as a whole sit on the initiative.
 */
import type {
  DocketImportDraft,
  DocketImportDraftItem,
  DocketImportIssue,
} from '@docket/work/chat-import-contract';
import { EntityList, EntityListRow } from '@docket/ui/components';
import { cn } from '@docket/ui/lib/utils';
import { DialogBody, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { describeObject } from '@/lib/actions/object';
import { formatCalendarDate } from '@/lib/format-date';

import { importIssueParts } from './describe-issue';

/** The key problems are filed under: an item's position, or the export as a whole. */
type ProblemKey = number | 'export';

/** Each item's problems as sentences, and the export's own under `export`. */
function problemsByItem(issues: readonly DocketImportIssue[]): ReadonlyMap<ProblemKey, string[]> {
  const problems = new Map<ProblemKey, string[]>();
  for (const issue of issues) {
    const { problem } = importIssueParts(issue);
    const [root, index] = issue.path;
    const key: ProblemKey = root === 'items' && typeof index === 'number' ? index : 'export';
    const list = problems.get(key) ?? [];
    list.push(`${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`);
    problems.set(key, list);
  }
  return problems;
}

/** What kind of Docket entity a preview row becomes. */
type PreviewKind = 'initiative' | 'project' | 'task';

/** One row of the preview. */
interface PreviewRow {
  readonly key: string;
  readonly kind: PreviewKind;
  readonly title: string;
  readonly due?: string;
  /**
   * How far the row sits in. The initiative and its projects share the edge, since every project
   * in the export is under its one initiative; tasks sit one step in, under their project.
   */
  readonly level: 0 | 1;
  readonly problems: readonly string[];
}

/** The names the import gives its initiative and its project for loose tasks. */
const IMPORT_TITLE = 'Imported from chat';
const LOOSE_TASKS_TITLE = 'Tasks from chat';

/** A project or task row for one item. */
function itemRow(
  item: DocketImportDraftItem,
  problems: ReadonlyMap<ProblemKey, string[]>,
): PreviewRow {
  const kind = item.kind === 'project' ? 'project' : 'task';
  return {
    key: `item-${String(item.index)}`,
    kind,
    title: item.title ?? (kind === 'project' ? 'Untitled project' : 'Untitled task'),
    ...(item.due ? { due: item.due } : {}),
    level: kind === 'project' ? 0 : 1,
    problems: problems.get(item.index) ?? [],
  };
}

/** The tasks that name this project as their parent and have no row yet. */
function tasksOf(
  project: DocketImportDraftItem,
  items: readonly DocketImportDraftItem[],
  placed: Set<number>,
): DocketImportDraftItem[] {
  if (!project.id) return [];
  const tasks = items.filter(
    (item) => item.kind !== 'project' && !placed.has(item.index) && item.parent === project.id,
  );
  for (const task of tasks) placed.add(task.index);
  return tasks;
}

/**
 * The plan a refused export would become, as rows: the initiative, each project followed by its
 * tasks, then "Tasks from chat" with the tasks that name no project in the export.
 */
function previewRows(
  draft: DocketImportDraft,
  problems: ReadonlyMap<ProblemKey, string[]>,
): PreviewRow[] {
  const rows: PreviewRow[] = [
    {
      key: 'export',
      kind: 'initiative',
      title: draft.title ?? IMPORT_TITLE,
      level: 0,
      problems: problems.get('export') ?? [],
    },
  ];
  const placed = new Set<number>();
  for (const project of draft.items.filter((item) => item.kind === 'project')) {
    rows.push(itemRow(project, problems));
    rows.push(...tasksOf(project, draft.items, placed).map((task) => itemRow(task, problems)));
  }
  const loose = draft.items.filter((item) => item.kind !== 'project' && !placed.has(item.index));
  if (loose.length > 0) {
    rows.push({ key: 'loose', kind: 'project', title: LOOSE_TASKS_TITLE, level: 0, problems: [] });
    rows.push(...loose.map((task) => itemRow(task, problems)));
  }
  return rows;
}

/** Props for {@link RowGlyph}. */
interface RowGlyphProps {
  readonly kind: PreviewKind;
}

/** The glyph Docket gives an entity of this kind, so each row says what it becomes. */
function RowGlyph({ kind }: RowGlyphProps): JSX.Element {
  const Icon = describeObject(kind).icon;
  return <Icon aria-hidden="true" className="text-on-surface-variant size-4" />;
}

/** Indents a task by its project's glyph and gap, so the task's glyph sits under the title. */
const LEVEL_INDENT: Record<PreviewRow['level'], string> = { 0: '', 1: 'pl-9' };

/** Props for {@link RowDetails}. */
interface RowDetailsProps {
  /** The due date, ready to read. */
  readonly due: string | null;
  readonly problems: readonly string[];
}

/** The lines under a row's title: its due date, then what it needs, one sentence per line. */
function RowDetails({ due, problems }: RowDetailsProps): JSX.Element {
  return (
    <span className="flex flex-col">
      {due === null ? null : <span>{`Due ${due}`}</span>}
      {problems.map((problem) => (
        <Text key={problem} as="span" token="body-medium" tone="error">
          {problem}
        </Text>
      ))}
    </span>
  );
}

/** Props for {@link ExportProblems}. */
interface ExportProblemsProps {
  readonly issues: readonly DocketImportIssue[];
  /** The export read as far as it goes; absent when its block is not valid JSON. */
  readonly draft: DocketImportDraft | undefined;
}

/** A refused export as the plan it would become, with each mistake on its item. */
export function ExportProblems({ issues, draft }: ExportProblemsProps): JSX.Element {
  const rows = previewRows(draft ?? { items: [] }, problemsByItem(issues));
  return (
    <DialogBody>
      <EntityList aria-label="The chatbot’s export">
        {rows.map((row) => {
          const due = formatCalendarDate(row.due, { month: 'short', day: 'numeric' });
          const detailed = due !== null || row.problems.length > 0;
          return (
            <EntityListRow
              key={row.key}
              interactive={false}
              className={cn(LEVEL_INDENT[row.level], detailed && 'items-start')}
              leading={<RowGlyph kind={row.kind} />}
              title={<span className="min-w-0 break-words whitespace-normal">{row.title}</span>}
              subtitle={detailed ? <RowDetails due={due} problems={row.problems} /> : undefined}
              wrap="all"
            />
          );
        })}
      </EntityList>
    </DialogBody>
  );
}
