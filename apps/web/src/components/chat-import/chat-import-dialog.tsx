'use client';

/**
 * Import from chat: copy an export prompt into any chatbot, paste its answer back, and review the
 * result as a planning-canvas draft. Nothing is created until the draft is committed.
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
  Field,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { InlineBanner } from '@docket/ui/components';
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

/** Props for {@link PromptRow}. */
interface PromptRowProps {
  readonly prompt: ChatImportPrompt;
}

/** One export prompt with its copy button. */
function PromptRow({ prompt }: PromptRowProps): JSX.Element {
  return (
    <li className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <Text as="p" token="label-large">
          {prompt.title}
        </Text>
        <Text as="p" token="body-small" tone="muted">
          {prompt.description}
        </Text>
      </div>
      <ActionButton
        variant="secondary"
        size="sm"
        label="Copy prompt"
        doneLabel="Copied"
        doneMessage={`${prompt.title} prompt copied.`}
        onAction={() => writeClipboard({ text: prompt.text, html: '' })}
      />
    </li>
  );
}

/** The answer the person pasted and the workspace it goes to. */
interface ChatImportInput {
  readonly orgId: string;
  readonly text: string;
}

/** Props for {@link ImportIssues}. */
interface ImportIssuesProps {
  readonly issues: readonly DocketImportIssue[];
}

/** Every reason a pasted answer was refused, in one critical banner. */
function ImportIssues({ issues }: ImportIssuesProps): JSX.Element | null {
  if (issues.length === 0) return null;
  return (
    <InlineBanner tone="critical" title="Nothing was imported. Fix these and paste again:">
      <ul className="list-disc pl-5">
        {issues.map((issue, index) => (
          <li key={`${issue.path.join('.')}-${String(index)}`}>{describeImportIssue(issue)}</li>
        ))}
      </ul>
    </InlineBanner>
  );
}

/** Parse locally first, then draft the plan and open it. */
function useChatImport(organizationId: string | null, onOpenChange: (open: boolean) => void) {
  const router = useRouter();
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

  return { text, setText, issues, submit, close, review };
}

/** The dialog hosted by `ChatImportProvider`. */
export function ChatImportDialog({
  organizationId,
  onOpenChange,
}: ChatImportDialogProps): JSX.Element {
  const { text, setText, issues, submit, close, review } = useChatImport(
    organizationId,
    onOpenChange,
  );
  return (
    <Dialog
      open={organizationId !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'standard' }}>
        <DialogHeader>
          <DialogTitle>Import from chat</DialogTitle>
          <DialogDescription>
            Copy a prompt into any chatbot, then paste its answer here. You review the tasks and
            projects as a draft plan; nothing is created until you commit it.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-6">
          <ul className="flex flex-col gap-3" aria-label="Prompts">
            {CHAT_IMPORT_PROMPTS.map((prompt) => (
              <PromptRow key={prompt.id} prompt={prompt} />
            ))}
          </ul>
          <Field
            label="Chatbot answer"
            {...(submit.isError ? { error: 'Could not read that answer. Try again.' } : {})}
          >
            <Textarea
              value={text}
              rows={8}
              placeholder="Paste the whole answer, including the docket-import block."
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </Field>
          <ImportIssues issues={issues} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={review} disabled={text.trim().length === 0 || submit.isPending}>
            {submit.isPending ? 'Drafting…' : 'Review as plan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
