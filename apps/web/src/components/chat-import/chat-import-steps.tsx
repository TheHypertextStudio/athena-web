'use client';

/**
 * The bodies of the Import from chat dialog. Each step fills the dialog on its own; the tracker in
 * the header is the only thing the steps share.
 */
import type { DocketImportIssue } from '@docket/work/chat-import-contract';
import { CHAT_IMPORT_PROMPTS, type ChatImportPrompt } from '@docket/work/chat-import-prompts';
import { Check, CheckCircle2, MessagesSquare, OpenBook, Tag } from '@docket/ui/icons';
import {
  ActionButton,
  DialogBody,
  ExclusiveChoice,
  Field,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { ComponentType, JSX } from 'react';

import { writeClipboard } from '@/lib/clipboard/write';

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
  readonly prompt: ChatImportPrompt;
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly failed: boolean;
}

/** Step 2: confirm the copy, then take the chatbot's reply. */
export function PasteStep({ prompt, text, onTextChange, failed }: PasteStepProps): JSX.Element {
  return (
    <DialogBody className="flex flex-col gap-5">
      <div className="bg-surface-container flex items-center gap-3 rounded-xl py-2 ps-3 pe-2">
        <CheckCircle2 aria-hidden="true" className="text-primary size-5 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col">
          <Text token="title-small">{prompt.title} prompt copied</Text>
          <Text token="body-small" tone="muted">
            Paste it into ChatGPT, Claude or any other chatbot.
          </Text>
        </div>
        <ActionButton
          variant="ghost"
          size="sm"
          label="Copy again"
          doneLabel="Copied"
          doneMessage={`${prompt.title} prompt copied.`}
          onAction={() => writeClipboard({ text: prompt.text, html: '' })}
        />
      </div>
      <Field
        label="Chatbot’s reply"
        {...(failed ? { error: 'Docket couldn’t read that reply. Try again.' } : {})}
      >
        <Textarea
          value={text}
          rows={8}
          placeholder="Paste the chatbot’s whole reply here."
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
): readonly { readonly where: string; readonly problems: readonly string[] }[] {
  const groups = new Map<string, string[]>();
  for (const issue of issues) {
    const { where, problem } = importIssueParts(issue);
    const sentence = `${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`;
    groups.set(where, [...(groups.get(where) ?? []), sentence]);
  }
  return Array.from(groups, ([where, problems]) => ({ where, problems }));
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
          <li key={group.where} className="bg-surface-container flex gap-4 px-4 py-3">
            <Text token="title-small" className="w-20 shrink-0">
              {group.where}
            </Text>
            <span className="flex min-w-0 flex-col gap-1">
              {group.problems.map((problem) => (
                <Text key={problem} token="body-medium">
                  {problem}
                </Text>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </DialogBody>
  );
}
