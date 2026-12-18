'use client';

/**
 * Import from chat: copy an export prompt into any chatbot, paste its answer back, and review the
 * result as a planning-canvas draft. Nothing is created until the draft is committed.
 *
 * @remarks
 * Each step owns the whole dialog and has one primary action: choose and copy a prompt, paste the
 * answer, and, when the answer is refused, read its problems before editing it. Problems replace
 * the paste step rather than growing it.
 */
import { parseDocketImport, type DocketImportIssue } from '@docket/work/chat-import-contract';
import { CHAT_IMPORT_PROMPTS, type ChatImportPrompt } from '@docket/work/chat-import-prompts';
import {
  ActionButton,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ExclusiveChoice,
  Field,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { api } from '@/lib/api';
import { writeClipboard } from '@/lib/clipboard/write';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { unwrap, useApiMutation } from '@/lib/query';

import { describeImportIssue } from './describe-issue';

/** Props for {@link ChatImportDialog}. */
export interface ChatImportDialogProps {
  /** The workspace to import into; the dialog is closed while null. */
  readonly organizationId: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

/** The answer the person pasted and the workspace it goes to. */
interface ChatImportInput {
  readonly orgId: string;
  readonly text: string;
}

/** Where the dialog stands. */
type ChatImportStep = 'choose' | 'paste' | 'problems';

/** Parse locally first, then draft the plan and open it. */
function useChatImport(organizationId: string | null, onOpenChange: (open: boolean) => void) {
  const router = useRouter();
  const [step, setStep] = useState<ChatImportStep>('choose');
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<readonly DocketImportIssue[]>([]);
  const submit = useApiMutation({
    mutationFn: (input: ChatImportInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['chat-import'].$post({
            param: { orgId: input.orgId },
            json: { text: input.text },
          }),
        'Could not read that answer. Check the pasted text and try again.',
      ),
    invalidateKeys: [['me', 'plans']],
  });

  function close(): void {
    setStep('choose');
    setText('');
    setIssues([]);
    submit.reset();
    onOpenChange(false);
  }

  function review(): void {
    if (!organizationId) return;
    const parsed = parseDocketImport(text);
    if (parsed.kind === 'invalid') {
      setIssues(parsed.issues);
      setStep('problems');
      return;
    }
    setIssues([]);
    submit.mutate(
      { orgId: organizationId, text },
      {
        onSuccess: (result) => {
          close();
          router.push(result.href);
        },
      },
    );
  }

  return { step, setStep, text, setText, issues, submit, close, review };
}

/** Props for {@link ChooseStep}. */
interface ChooseStepProps {
  readonly prompt: ChatImportPrompt;
  readonly onPromptChange: (id: string) => void;
}

/** Step 1: pick the one prompt that fits the conversation. */
function ChooseStep({ prompt, onPromptChange }: ChooseStepProps): JSX.Element {
  return (
    <DialogBody className="flex flex-col gap-3">
      <ExclusiveChoice
        label="What to bring over"
        fill
        value={prompt.id}
        onValueChange={onPromptChange}
        items={CHAT_IMPORT_PROMPTS.map((item) => ({ value: item.id, label: item.title }))}
      />
      <Text as="p" token="body-medium" tone="muted">
        {prompt.description}
      </Text>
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

/** Step 2: paste the chatbot's answer. */
function PasteStep({ prompt, text, onTextChange, failed }: PasteStepProps): JSX.Element {
  return (
    <DialogBody className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <Text as="p" token="body-medium" tone="muted">
          {prompt.title} prompt copied. Paste it into your chatbot.
        </Text>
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
        label="Chatbot answer"
        {...(failed ? { error: 'Could not read that answer. Try again.' } : {})}
      >
        <Textarea
          value={text}
          rows={10}
          placeholder="Paste the whole answer, including the docket-import block."
          onChange={(event) => {
            onTextChange(event.target.value);
          }}
        />
      </Field>
    </DialogBody>
  );
}

/** Props for {@link ProblemsStep}. */
interface ProblemsStepProps {
  readonly issues: readonly DocketImportIssue[];
}

/** Step 2, refused: every reason the answer was refused, in item order. */
function ProblemsStep({ issues }: ProblemsStepProps): JSX.Element {
  return (
    <DialogBody>
      <ul className="flex list-disc flex-col gap-1 pl-5" aria-label="Problems in the answer">
        {issues.map((issue, index) => (
          <li key={`${issue.path.join('.')}-${String(index)}`}>
            <Text as="span" token="body-medium">
              {describeImportIssue(issue)}
            </Text>
          </li>
        ))}
      </ul>
    </DialogBody>
  );
}

/** What each step says under the title. */
const STEP_DESCRIPTION: Record<ChatImportStep, string> = {
  choose: 'Step 1 of 2. Choose what to bring over, then paste the prompt into any chatbot.',
  paste:
    'Step 2 of 2. Paste the chatbot’s whole answer. You review it as a draft plan; nothing is created until you commit it.',
  problems:
    'Nothing was imported. Fix these in the answer, or ask the chatbot to correct them, then review again.',
};

/** Props for {@link StepActions}. */
interface StepActionsProps {
  readonly step: ChatImportStep;
  readonly prompt: ChatImportPrompt;
  readonly onStep: (step: ChatImportStep) => void;
  readonly onClose: () => void;
  readonly onReview: () => void;
  readonly canReview: boolean;
  readonly pending: boolean;
}

/** The one forward action each step offers, with its way back. */
function StepActions({
  step,
  prompt,
  onStep,
  onClose,
  onReview,
  canReview,
  pending,
}: StepActionsProps): JSX.Element {
  return (
    <>
      {step === 'choose' ? (
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <ActionButton
            label="Copy prompt"
            doneLabel="Copied"
            doneMessage={`${prompt.title} prompt copied.`}
            onAction={async () => {
              const copied = await writeClipboard({ text: prompt.text, html: '' });
              if (copied) onStep('paste');
              return copied;
            }}
          />
        </>
      ) : step === 'paste' ? (
        <>
          <Button
            variant="ghost"
            onClick={() => {
              onStep('choose');
            }}
          >
            Back
          </Button>
          <Button onClick={onReview} disabled={!canReview}>
            {pending ? 'Drafting…' : 'Review as plan'}
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onStep('paste');
            }}
          >
            Edit answer
          </Button>
        </>
      )}
    </>
  );
}

/** The dialog hosted by `ChatImportProvider`. */
export function ChatImportDialog({
  organizationId,
  onOpenChange,
}: ChatImportDialogProps): JSX.Element {
  const { step, setStep, text, setText, issues, submit, close, review } = useChatImport(
    organizationId,
    onOpenChange,
  );
  const [promptId, setPromptId] = useState(CHAT_IMPORT_PROMPTS[0]?.id ?? '');
  const prompt = CHAT_IMPORT_PROMPTS.find((item) => item.id === promptId) ?? CHAT_IMPORT_PROMPTS[0];
  if (!prompt) throw new Error('Import from chat has no prompts.');
  return (
    <Dialog
      open={organizationId !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'standard' }}>
        <DialogHeader>
          <DialogTitle>{step === 'problems' ? 'Fix the answer' : 'Import from chat'}</DialogTitle>
          <DialogDescription>{STEP_DESCRIPTION[step]}</DialogDescription>
        </DialogHeader>
        {step === 'choose' ? (
          <ChooseStep prompt={prompt} onPromptChange={setPromptId} />
        ) : step === 'paste' ? (
          <PasteStep prompt={prompt} text={text} onTextChange={setText} failed={submit.isError} />
        ) : (
          <ProblemsStep issues={issues} />
        )}
        <DialogFooter>
          <StepActions
            step={step}
            prompt={prompt}
            onStep={setStep}
            onClose={close}
            onReview={review}
            canReview={text.trim().length > 0 && !submit.isPending}
            pending={submit.isPending}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
