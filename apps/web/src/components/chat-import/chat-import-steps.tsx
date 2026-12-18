'use client';

/**
 * The bodies of the Import from chat dialog. Each step fills the dialog on its own; the tracker in
 * the header is the only thing the steps share.
 */
import { formatDocketImport, type DocketImportIssue } from '@docket/work/chat-import-contract';
import { CHAT_IMPORT_PROMPTS, type ChatImportPrompt } from '@docket/work/chat-import-prompts';
import { Check, MessagesSquare, OpenBook, Tag } from '@docket/ui/icons';
import {
  DialogBody,
  ExclusiveChoice,
  Field,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { ComponentType, JSX } from 'react';

import { importIssueParts } from './describe-issue';

/** Where the dialog stands. Problems belong to the paste step: the reply is what needs work. */
export type ChatImportStep = 'choose' | 'paste' | 'problems';

/** A glyph that tells the three prompts apart at a glance. */
const PROMPT_ICONS: Readonly<Record<string, ComponentType<{ className?: string }>>> = {
  'whole-conversation': MessagesSquare,
  'one-topic': Tag,
  'research-thread': OpenBook,
};

const TRACKER = [
  { number: 1, label: 'Copy a prompt' },
  { number: 2, label: 'Paste the reply' },
] as const;

/** Props for {@link StepTracker}. */
interface StepTrackerProps {
  readonly step: ChatImportStep;
}

/** Two numbered steps, so the person always knows how far along they are and what is left. */
export function StepTracker({ step }: StepTrackerProps): JSX.Element {
  const current = step === 'choose' ? 1 : 2;
  return (
    <ol className="flex items-center gap-2" aria-label="Import steps">
      {TRACKER.map((item, index) => {
        const done = item.number < current;
        const active = item.number === current;
        return (
          <li
            key={item.number}
            className="flex items-center gap-2"
            aria-current={active ? 'step' : undefined}
          >
            {index > 0 ? <span aria-hidden="true" className="bg-outline-variant h-px w-6" /> : null}
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-6 items-center justify-center rounded-full [&>svg]:size-4',
                done || active
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-highest text-on-surface-variant',
              )}
            >
              {done ? <Check /> : <Text token="label-medium">{item.number}</Text>}
            </span>
            <Text token="label-large" tone={active ? 'default' : 'muted'}>
              {item.label}
            </Text>
          </li>
        );
      })}
    </ol>
  );
}

/** Props for {@link ChooseStep}. */
interface ChooseStepProps {
  readonly prompt: ChatImportPrompt;
  readonly onPromptChange: (id: string) => void;
}

/** Step 1: pick the one prompt that fits the conversation. */
export function ChooseStep({ prompt, onPromptChange }: ChooseStepProps): JSX.Element {
  return (
    <DialogBody>
      <ExclusiveChoice
        label="What to bring over"
        layout="list"
        value={prompt.id}
        onValueChange={onPromptChange}
        items={CHAT_IMPORT_PROMPTS.map((item) => ({
          value: item.id,
          label: item.title,
          description: item.description,
          ...(PROMPT_ICONS[item.id] ? { icon: PROMPT_ICONS[item.id] } : {}),
        }))}
      />
    </DialogBody>
  );
}

/** Props for {@link PasteStep}. */
interface PasteStepProps {
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly failed: boolean;
}

/**
 * Step 2: take the chatbot's reply. A reply pasted into the empty field arrives laid out, with its
 * import block indented, so the person can read what they are about to review.
 */
export function PasteStep({ text, onTextChange, failed }: PasteStepProps): JSX.Element {
  return (
    <DialogBody>
      <Field
        label="Chatbot’s reply"
        {...(failed ? { error: 'Docket couldn’t read that reply. Try again.' } : {})}
      >
        <Textarea
          value={text}
          rows={12}
          spellCheck={false}
          className="text-body-small font-mono"
          placeholder="Paste the chatbot’s whole reply here."
          onPaste={(event) => {
            if (text.trim().length > 0) return;
            const pasted = event.clipboardData.getData('text/plain');
            if (pasted.length === 0) return;
            event.preventDefault();
            onTextChange(formatDocketImport(pasted));
          }}
          onChange={(event) => {
            onTextChange(event.target.value);
          }}
        />
      </Field>
    </DialogBody>
  );
}

/** Problems that share an item, so each item is named once. */
function groupByItem(
  issues: readonly DocketImportIssue[],
): readonly {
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

/** Props for {@link ProblemsStep}. */
interface ProblemsStepProps {
  readonly issues: readonly DocketImportIssue[];
}

/** Step 2, refused: what each item of the reply needs, in item order. */
export function ProblemsStep({ issues }: ProblemsStepProps): JSX.Element {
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
