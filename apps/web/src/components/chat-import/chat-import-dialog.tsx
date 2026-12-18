'use client';

/**
 * Import from a chatbot: bring a conversation's outcome into Docket from a chatbot that can't
 * connect to it, such as Gemini in NotebookLM.
 *
 * @remarks
 * A chatbot with Docket's MCP connector drafts plans itself. One without it still holds the whole
 * conversation, with its files and sources, which the person often can't copy out. So Docket gives
 * the person one prompt to send in that chat; the chatbot writes a small `docket-import` export,
 * and the person pastes that back. The raw conversation stays in the chatbot.
 *
 * Each step owns the whole dialog and has one primary action: copy the prompt, then paste the
 * reply. A valid export opens straight on the planning canvas, which draws its initiative, projects
 * and tasks as the entities they will become; the dialog does not redraw them. Only a reply that
 * needs work keeps the dialog open: a refused export lists what each item needs and copies a fix
 * request for the chatbot, and text with no export is sent nowhere until the person chooses to
 * have Athena read it.
 */
import { parseDocketImport, type DocketImportParse } from '@docket/work/chat-import-contract';
import { Copy } from '@docket/ui/icons';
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
import { type JSX, useMemo, useState } from 'react';

import { api } from '@/lib/api';
import { writeClipboard } from '@/lib/clipboard/write';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { unwrap, useApiMutation } from '@/lib/query';

import { ProblemsList, ProseNotice } from './chat-import-review';
import { type ChatImportStep, PasteStep, StepTracker } from './chat-import-steps';
import { fixRequest } from './describe-issue';
import { exportPromptText } from './export-prompt';

/** Props for {@link ChatImportDialog}. */
export interface ChatImportDialogProps {
  /** The workspace to import into; the dialog is closed while null. */
  readonly organizationId: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

/** The reply the person pasted and the workspace it goes to. */
interface ChatImportInput {
  readonly orgId: string;
  readonly text: string;
}

/** What the paste step waits for: the answer to the prompt, or to a fix request. */
type ChatImportAwaiting = 'prompt' | 'fix';

/** What the dialog shows: the step, and for a reply that needs work, what is wrong with it. */
type ChatImportView = 'copy' | 'paste' | 'repaste' | 'problems' | 'prose';

/** The view for a step and, for a reply that needs work, the parsed reply. */
function viewOf(
  step: ChatImportStep,
  awaiting: ChatImportAwaiting,
  parsed: DocketImportParse,
): ChatImportView {
  if (step === 'copy') return 'copy';
  if (step === 'paste') return awaiting === 'fix' ? 'repaste' : 'paste';
  return parsed.kind === 'invalid' ? 'problems' : 'prose';
}

/** Draft the plan from the pasted reply and open it. */
function useOpenDraft() {
  const router = useRouter();
  const submit = useApiMutation({
    mutationFn: (input: ChatImportInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['chat-import'].$post({
            param: { orgId: input.orgId },
            json: { text: input.text },
          }),
        'Docket couldn’t open the draft plan. Try again.',
      ),
    invalidateKeys: [['me', 'plans']],
  });
  function open(input: ChatImportInput, onOpened: () => void): void {
    submit.mutate(input, {
      onSuccess: (result) => {
        onOpened();
        router.push(result.href);
      },
    });
  }
  return { open, pending: submit.isPending, reset: submit.reset };
}

/** The dialog's state and the moves between its steps. */
function useChatImportFlow(organizationId: string | null, onOpenChange: (open: boolean) => void) {
  const [step, setStep] = useState<ChatImportStep>('copy');
  const [awaiting, setAwaiting] = useState<ChatImportAwaiting>('prompt');
  const [text, setText] = useState('');
  const [fixText, setFixText] = useState('');
  const [rejected, setRejected] = useState('');
  const parsed = useMemo(() => parseDocketImport(text), [text]);
  const draft = useOpenDraft();

  function close(): void {
    setStep('copy');
    setAwaiting('prompt');
    setText('');
    setFixText('');
    setRejected('');
    draft.reset();
    onOpenChange(false);
  }

  /** Copy text for the chatbot, then wait for its answer in an empty paste field. */
  async function copyFor(next: ChatImportAwaiting, value: string): Promise<boolean> {
    const copied = await writeClipboard({ text: value, html: '' });
    if (!copied) return false;
    if (next === 'fix') {
      setRejected(text);
      setFixText(value);
    }
    setAwaiting(next);
    setText('');
    setStep('paste');
    return true;
  }

  /** One step back; leaving a fix request's paste step brings the refused reply back. */
  function back(): void {
    if (step === 'review') {
      setStep('paste');
    } else if (awaiting === 'fix') {
      setText(rejected);
      setAwaiting('prompt');
      setStep('review');
    } else {
      setStep('copy');
    }
  }

  /** A valid export opens as a draft plan; anything else is shown for the person to deal with. */
  function advance(value: string): void {
    setText(value);
    if (parseDocketImport(value).kind !== 'block') {
      setStep('review');
    } else if (organizationId) {
      draft.open({ orgId: organizationId, text: value }, close);
    }
  }

  return {
    step,
    view: viewOf(step, awaiting, parsed),
    awaiting,
    text,
    setText,
    parsed,
    fixText,
    pending: draft.pending,
    close,
    copyFor,
    back,
    pasted: advance,
    review: () => {
      advance(text);
    },
    open: () => {
      if (organizationId) draft.open({ orgId: organizationId, text }, close);
    },
  };
}

/** Everything a step's body and actions read. */
type ChatImportFlow = ReturnType<typeof useChatImportFlow>;

/** What each view says under the title. */
const VIEW_DESCRIPTION: Record<ChatImportView, string> = {
  copy: 'For chatbots that can’t connect to Docket, like Gemini in NotebookLM. Send this prompt in the chat you want to import.',
  paste: 'Copy the chatbot’s reply and paste it here.',
  repaste: 'Send the fix request in the same chat, then paste its reply here.',
  problems: 'The chatbot’s export has mistakes.',
  prose: 'This isn’t the chatbot’s export.',
};

/** Props shared by a view's body and actions. */
interface ViewProps {
  readonly flow: ChatImportFlow;
}

/** The body of the current view. The copy step has none: its description says it all. */
function ViewBody({ flow }: ViewProps): JSX.Element | null {
  const { parsed } = flow;
  switch (flow.view) {
    case 'copy':
      return null;
    case 'paste':
    case 'repaste':
      return (
        <PasteStep
          text={flow.text}
          opening={flow.pending}
          onTextChange={flow.setText}
          onPasted={flow.pasted}
        />
      );
    default:
      if (parsed.kind === 'invalid') return <ProblemsList issues={parsed.issues} />;
      return <ProseNotice length={flow.text.trim().length} />;
  }
}

/** Props for {@link CopyPromptButton}. */
interface CopyPromptButtonProps extends ViewProps {
  readonly label: string;
  /** Take focus when the step opens, so Enter copies. */
  readonly autoFocus?: boolean;
}

/** Copy the prompt and move on to the paste step. */
function CopyPromptButton({ flow, label, autoFocus = false }: CopyPromptButtonProps): JSX.Element {
  return (
    <ActionButton
      autoFocus={autoFocus}
      icon={<Copy />}
      label={label}
      doneLabel="Copied"
      doneMessage="Prompt copied. Paste it into your chatbot."
      onAction={() => flow.copyFor('prompt', exportPromptText())}
    />
  );
}

/** The way back from every view but the first. */
function BackButton({ flow }: ViewProps): JSX.Element {
  return (
    <Button variant="ghost" onClick={flow.back}>
      Back
    </Button>
  );
}

/** The first step: copy the prompt. */
function CopyActions({ flow }: ViewProps): JSX.Element {
  return (
    <>
      <Button variant="ghost" onClick={flow.close}>
        Cancel
      </Button>
      <CopyPromptButton flow={flow} label="Copy prompt" autoFocus />
    </>
  );
}

/** The paste step: copy again without leaving, or review what was typed or edited. */
function PasteActions({ flow }: ViewProps): JSX.Element {
  const fix = flow.awaiting === 'fix';
  return (
    <>
      <BackButton flow={flow} />
      <ActionButton
        variant="secondary"
        icon={<Copy />}
        label={fix ? 'Copy fix request again' : 'Copy prompt again'}
        doneLabel="Copied"
        doneMessage={fix ? 'Fix request copied.' : 'Prompt copied.'}
        onAction={() => writeClipboard({ text: fix ? flow.fixText : exportPromptText(), html: '' })}
      />
      <Button onClick={flow.review} disabled={flow.pending || flow.text.trim().length === 0}>
        {flow.pending ? 'Opening…' : 'Continue'}
      </Button>
    </>
  );
}

/** A refused export: copy what the chatbot needs to fix, then wait for its new reply. */
function ProblemsActions({ flow }: ViewProps): JSX.Element {
  const issues = flow.parsed.kind === 'invalid' ? flow.parsed.issues : [];
  return (
    <>
      <BackButton flow={flow} />
      <ActionButton
        icon={<Copy />}
        label="Copy fix request"
        doneLabel="Copied"
        doneMessage="Fix request copied. Paste it into your chatbot."
        onAction={() => flow.copyFor('fix', fixRequest(issues))}
      />
    </>
  );
}

/** Text with no export: send the prompt again, or choose to have Athena draft a task from it. */
function ProseActions({ flow }: ViewProps): JSX.Element {
  return (
    <>
      <BackButton flow={flow} />
      <Button variant="secondary" onClick={flow.open} disabled={flow.pending}>
        {flow.pending ? 'Drafting…' : 'Draft a task with Athena'}
      </Button>
      <CopyPromptButton flow={flow} label="Copy prompt again" />
    </>
  );
}

/** The actions of the current view: its way back, then its one primary action. */
function ViewActions({ flow }: ViewProps): JSX.Element {
  switch (flow.view) {
    case 'copy':
      return <CopyActions flow={flow} />;
    case 'paste':
    case 'repaste':
      return <PasteActions flow={flow} />;
    case 'problems':
      return <ProblemsActions flow={flow} />;
    case 'prose':
      return <ProseActions flow={flow} />;
  }
}

/** The dialog hosted by `ChatImportProvider`. */
export function ChatImportDialog({
  organizationId,
  onOpenChange,
}: ChatImportDialogProps): JSX.Element {
  const flow = useChatImportFlow(organizationId, onOpenChange);
  return (
    <Dialog
      open={organizationId !== null}
      onOpenChange={(open) => {
        if (!open) flow.close();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'standard' }}>
        <DialogHeader className="gap-3">
          <DialogTitle>Import from a chatbot</DialogTitle>
          <StepTracker step={flow.step} />
          <DialogDescription>{VIEW_DESCRIPTION[flow.view]}</DialogDescription>
        </DialogHeader>
        <ViewBody flow={flow} />
        <DialogFooter>
          <ViewActions flow={flow} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
