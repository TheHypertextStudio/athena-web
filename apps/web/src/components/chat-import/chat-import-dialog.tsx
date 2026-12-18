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
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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

/** The dialog hosted by `ChatImportProvider`. */
export function ChatImportDialog({ organizationId, onOpenChange }: ChatImportDialogProps): JSX.Element {
  const router = useRouter();
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<readonly DocketImportIssue[]>([]);
  const submit = useApiMutation({
    mutationFn: (input: { readonly orgId: string; readonly text: string }) =>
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

  return (
    <Dialog open={organizationId !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent presentation={{ kind: 'centered', size: 'standard' }}>
        <DialogHeader>
          <DialogTitle>Import from chat</DialogTitle>
          <DialogDescription>
            Copy a prompt into any chatbot, then paste its answer here. You review the tasks and
            projects as a draft plan; nothing is created until you commit it.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-3" aria-label="Prompts">
          {CHAT_IMPORT_PROMPTS.map((prompt) => (
            <PromptRow key={prompt.id} prompt={prompt} />
          ))}
        </ul>
        <Field
          label="Chatbot answer"
          error={submit.isError ? 'Could not read that answer. Try again.' : undefined}
        >
          <Textarea
            value={text}
            rows={8}
            placeholder="Paste the whole answer, including the docket-import block."
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        {issues.length > 0 ? (
          <div role="alert" className="flex flex-col gap-1">
            <Text as="p" token="label-large">
              Nothing was imported. Fix these and paste again:
            </Text>
            <ul className="list-disc pl-5">
              {issues.map((issue, index) => (
                <li key={`${issue.path.join('.')}-${String(index)}`}>
                  <Text as="span" token="body-small">
                    {describeImportIssue(issue)}
                  </Text>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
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
