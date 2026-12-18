'use client';

/**
 * Import from chat: copy an export prompt into any chatbot, paste its answer back, and review the
 * result as a planning-canvas draft. Nothing is created until the draft is committed.
 *
 * @remarks
 * Each step owns the whole dialog and has one primary action: choose and copy a prompt, paste the
 * reply, and, when the reply is refused, read what each item needs before editing it. Problems
 * replace the paste step rather than growing it, and the header tracker keeps the place in view.
 */
import { parseDocketImport, type DocketImportIssue } from '@docket/work/chat-import-contract';
import { CHAT_IMPORT_PROMPTS, type ChatImportPrompt } from '@docket/work/chat-import-prompts';
import {
  ActionButton,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@docket/ui/primitives';
import { Copy } from '@docket/ui/icons';
import { type JSX, useState } from 'react';

import { api } from '@/lib/api';
import { writeClipboard } from '@/lib/clipboard/write';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { unwrap, useApiMutation } from '@/lib/query';

import {
  type ChatImportStep,
  ChooseStep,
  PasteStep,
  ProblemsStep,
  StepTracker,
} from './chat-import-steps';
import { fixRequest } from './describe-issue';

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
        'Docket couldn’t read that reply. Check the pasted text and try again.',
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

/** What each step says under the title. */
const STEP_DESCRIPTION: Record<ChatImportStep, string> = {
  choose:
    'Pick what this chat was about. Docket gives you a prompt that turns the chat into tasks and projects.',
  paste:
    'The prompt is on your clipboard. Paste it into the chat you want to bring over, in ChatGPT, Claude or any chatbot, then paste its whole reply here.',
  problems:
    'Nothing was imported. Ask the chatbot to fix these, or edit the reply yourself, then review again.',
};

/** Props for {@link StepActions}. */
interface StepActionsProps {
  readonly step: ChatImportStep;
  readonly prompt: ChatImportPrompt;
  readonly issues: readonly DocketImportIssue[];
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
  issues,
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
          <ActionButton
            variant="secondary"
            icon={<Copy />}
            label="Copy prompt again"
            doneLabel="Copied"
            doneMessage="Prompt copied."
            onAction={() => writeClipboard({ text: prompt.text, html: '' })}
          />
          <Button onClick={onReview} disabled={!canReview}>
            {pending ? 'Drafting…' : 'Review as plan'}
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <ActionButton
            variant="secondary"
            label="Copy fix request"
            doneLabel="Copied"
            doneMessage="Fix request copied. Paste it into your chatbot."
            onAction={() => writeClipboard({ text: fixRequest(issues), html: '' })}
          />
          <Button
            onClick={() => {
              onStep('paste');
            }}
          >
            Edit reply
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
        <DialogHeader className="gap-3">
          <DialogTitle>Import from chat</DialogTitle>
          <StepTracker step={step} />
          <DialogDescription>{STEP_DESCRIPTION[step]}</DialogDescription>
        </DialogHeader>
        {step === 'choose' ? (
          <ChooseStep prompt={prompt} onPromptChange={setPromptId} />
        ) : step === 'paste' ? (
          <PasteStep text={text} onTextChange={setText} failed={submit.isError} />
        ) : (
          <ProblemsStep issues={issues} />
        )}
        <DialogFooter>
          <StepActions
            step={step}
            prompt={prompt}
            issues={issues}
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
