'use client';

/**
 * The bodies of the Import from a chatbot dialog for a reply that needs work.
 *
 * @remarks
 * A valid export never shows here: it opens straight on the planning canvas, which already draws
 * its initiative, projects and tasks as what they are. A refused export lists what each item needs,
 * by the item's title. Text with no export is most often part of the conversation itself, which can
 * hold anything, so nothing is sent until the person chooses to have Athena read it.
 */
import {
  CHAT_IMPORT_PROSE_READ_LIMIT,
  type DocketImportIssue,
} from '@docket/work/chat-import-contract';
import { DialogBody, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { importIssueParts } from './describe-issue';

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

/** Text with no export: what happens to it if the person has Athena read it. */
export function ProseNotice({ length }: ProseNoticeProps): JSX.Element {
  const limit =
    length > CHAT_IMPORT_PROSE_READ_LIMIT
      ? ` Athena reads the first ${CHAT_IMPORT_PROSE_READ_LIMIT.toLocaleString('en-US')} characters.`
      : '';
  return (
    <DialogBody>
      <Text as="p" token="body-medium">
        {`Docket doesn’t keep pasted text.${limit}`}
      </Text>
    </DialogBody>
  );
}
