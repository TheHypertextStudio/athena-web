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
 * Each step owns the whole dialog and has two actions: the way back and one primary action. Copy
 * the prompt, then paste the reply. An export Docket can read opens straight on the planning canvas
 * as a draft plan, including one with mistakes: Docket repairs those and marks each item it changed
 * on the canvas, where every title, date and project can be edited, so the person never sends the
 * chatbot a correction for something Docket could read. A reply Docket can't use moves on to its
 * own Review step rather than changing the Reply step in place: an export that is cut off copies a
 * fix request for the chatbot, and text with no export is sent nowhere; Back returns it to the
 * field.
 */
import { parseDocketImport, type DocketImportParse } from '@docket/work/chat-import-contract';
import { repairDocketImport } from '@docket/work/chat-import-repair';
import { useFocusOnMount } from '@docket/ui/hooks';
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
import { type JSX, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { writeClipboard } from '@/lib/clipboard/write';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { unwrap, useApiMutation } from '@/lib/query';

import { type ChatImportStep, ImportSteps, PasteStep } from './chat-import-steps';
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
type ChatImportView = 'copy' | 'paste' | 'repaste' | 'problems' | 'missing';

/** The view for a step, what the paste step waits for, and the parsed reply. */
function viewOf(
  step: ChatImportStep,
  awaiting: ChatImportAwaiting,
  parsed: DocketImportParse,
): ChatImportView {
  if (step === 'copy') return 'copy';
  if (step === 'paste') return awaiting === 'fix' ? 'repaste' : 'paste';
  return parsed.kind === 'invalid' ? 'problems' : 'missing';
}

/** Whether a reply opens as a draft plan: its export is valid, or Docket can repair it. */
function opensAsPlan(value: string): boolean {
  const parsed = parseDocketImport(value);
  if (parsed.kind === 'block') return true;
  return parsed.kind === 'invalid' && repairDocketImport(value) !== null;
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
  const [rejected, setRejected] = useState('');
  // False until the person leaves the first step. The dialog places focus when it opens; after
  // that, each step's main control takes focus as it appears.
  const [moved, setMoved] = useState(false);
  const openFocus = useRef<HTMLButtonElement>(null);
  const parsed = useMemo(() => parseDocketImport(text), [text]);
  const draft = useOpenDraft();

  function close(): void {
    setStep('copy');
    setAwaiting('prompt');
    setText('');
    setRejected('');
    setMoved(false);
    draft.reset();
    onOpenChange(false);
  }

  /** Copy text for the chatbot, then wait for its answer in an empty paste field. */
  async function copyFor(next: ChatImportAwaiting, value: string): Promise<boolean> {
    const copied = await writeClipboard({ text: value, html: '' });
    if (!copied) return false;
    if (next === 'fix') setRejected(text);
    setAwaiting(next);
    setText('');
    setStep('paste');
    setMoved(true);
    return true;
  }

  /** One step back; leaving a fix request's paste step brings the refused reply back. */
  function back(): void {
    setMoved(true);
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

  /** An export Docket can read opens as a draft plan; anything else moves on to Review. */
  function advance(value: string): void {
    setText(value);
    if (!opensAsPlan(value)) {
      setStep('review');
      setMoved(true);
    } else if (organizationId) {
      draft.open({ orgId: organizationId, text: value }, close);
    }
  }

  return {
    step,
    view: viewOf(step, awaiting, parsed),
    text,
    setText,
    parsed,
    pending: draft.pending,
    moved,
    openFocus,
    close,
    copyFor,
    back,
    pasted: advance,
    review: () => {
      advance(text);
    },
  };
}

/** Everything a step's body and actions read. */
type ChatImportFlow = ReturnType<typeof useChatImportFlow>;

/** What each view says under the title: what to do, and for a reply that needs work, why. */
const VIEW_DESCRIPTION: Record<ChatImportView, string> = {
  copy: 'For chatbots that can’t connect to Docket, like Gemini in NotebookLM. Send this prompt in the chat you want to import.',
  paste: 'Copy the chatbot’s reply and paste the reply here.',
  repaste: 'Send the fix request in the same chat, then paste the reply here.',
  problems: 'Docket can’t read this export. Copy the fix request into the same chat.',
  missing: 'That text has no export. Paste the chatbot’s whole reply, or copy the prompt again.',
};

/** Props shared by a view's body and actions. */
interface ViewProps {
  readonly flow: ChatImportFlow;
}

/** The body of the current view. Only the paste steps have one; the rest say it all above. */
function ViewBody({ flow }: ViewProps): JSX.Element | null {
  if (flow.view !== 'paste' && flow.view !== 'repaste') return null;
  return (
    <PasteStep
      text={flow.text}
      opening={flow.pending}
      onTextChange={flow.setText}
      onPasted={flow.pasted}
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

/** Props for {@link CopyPromptButton}. */
interface CopyPromptButtonProps extends ViewProps {
  readonly label: string;
}

/**
 * Copy the prompt and move on to the paste step. It takes focus when its step appears, so Enter
 * copies; when the dialog opens on it, the dialog's open handling focuses it through `openFocus`.
 */
function CopyPromptButton({ flow, label }: CopyPromptButtonProps): JSX.Element {
  const focusRef = useFocusOnMount(flow.moved, flow.openFocus);
  return (
    <ActionButton
      ref={focusRef}
      icon={<Copy />}
      label={label}
      doneLabel="Copied"
      doneMessage="Prompt copied. Paste the prompt into your chatbot."
      onAction={() => flow.copyFor('prompt', exportPromptText())}
    />
  );
}

/** The first step: copy the prompt. */
function CopyActions({ flow }: ViewProps): JSX.Element {
  return (
    <>
      <Button variant="ghost" onClick={flow.close}>
        Cancel
      </Button>
      <CopyPromptButton flow={flow} label="Copy prompt" />
    </>
  );
}

/** The paste step: open what was typed or edited. Copying again is one step back. */
function PasteActions({ flow }: ViewProps): JSX.Element {
  return (
    <>
      <BackButton flow={flow} />
      <Button onClick={flow.review} disabled={flow.pending || flow.text.trim().length === 0}>
        {flow.pending ? 'Opening…' : 'Continue'}
      </Button>
    </>
  );
}

/** An export Docket can't read: copy what the chatbot needs to fix, then wait for its reply. */
function ProblemsActions({ flow }: ViewProps): JSX.Element {
  const issues = flow.parsed.kind === 'invalid' ? flow.parsed.issues : [];
  const focusRef = useFocusOnMount<HTMLButtonElement>();
  return (
    <>
      <BackButton flow={flow} />
      <ActionButton
        ref={focusRef}
        icon={<Copy />}
        label="Copy fix request"
        doneLabel="Copied"
        doneMessage="Fix request copied. Paste the request into your chatbot."
        onAction={() => flow.copyFor('fix', fixRequest(issues))}
      />
    </>
  );
}

/** Text with no export: go back to fix the paste, or send the prompt again. */
function MissingActions({ flow }: ViewProps): JSX.Element {
  return (
    <>
      <BackButton flow={flow} />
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
    case 'missing':
      return <MissingActions flow={flow} />;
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
      <DialogContent
        presentation={{ kind: 'centered', size: 'standard' }}
        onOpenAutoFocus={(event) => {
          // The dialog's own open focus would land on its close button; start on Copy prompt so
          // Enter copies, and keep the record of the opener so focus returns there on close.
          const button = flow.openFocus.current;
          if (!button) return;
          event.preventDefault();
          button.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Import from a chatbot</DialogTitle>
          <ImportSteps step={flow.step} />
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
