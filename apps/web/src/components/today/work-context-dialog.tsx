'use client';

/** `today/work-context-dialog` — hand notes, links and files to work an agent is doing. */
import { EntityList, EntityListRow } from '@docket/ui/components';
import { FileText, Link as LinkIcon, MoreHorizontal, Paperclip } from '@docket/ui/icons';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { type JSX, useRef, useState } from 'react';

import {
  type ContextTarget,
  useWorkContext,
  type WorkContextItem,
  type WorkContextState,
} from './use-work-context';

/** Matches the server's limit on one note. */
const TEXT_LIMIT = 50_000;

const ICONS = { text: FileText, url: LinkIcon, file: Paperclip } as const;

/** Where an item opens, for the kinds that open. */
function itemHref(item: WorkContextItem): string | null {
  if (item.kind === 'url') return item.url;
  return item.kind === 'file'
    ? `/v1/me/session-context/${encodeURIComponent(item.id)}/content`
    : null;
}

/** Props for {@link ContextItemRow}. */
interface ContextItemRowProps {
  readonly item: WorkContextItem;
  readonly state: WorkContextState;
}

/** Who added an item, and whether it is kept on the task. */
function itemDetail(item: WorkContextItem): string | undefined {
  const added = item.addedBy === null ? null : `Added by ${item.addedBy}`;
  if (item.attachmentId === null) return added ?? undefined;
  return added === null ? 'Saved to task' : `${added}. Saved to task.`;
}

/** Keep an item on the task, or take it back from the agent. */
function ContextItemMenu({ item, state }: ContextItemRowProps): JSX.Element | null {
  const { canAdd = false, canSave = false } = state.context ?? {};
  const savable = canSave && item.attachmentId === null;
  if (!canAdd && !savable) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          iconOnly
          aria-label={`More actions for ${item.title}`}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {savable ? (
          <DropdownMenuItem
            onSelect={() => {
              state.save(item.id);
            }}
          >
            Save to task
          </DropdownMenuItem>
        ) : null}
        {canAdd ? (
          <DropdownMenuItem
            onSelect={() => {
              state.remove(item.id);
            }}
          >
            Remove
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One note, link or file. */
function ContextItemRow({ item, state }: ContextItemRowProps): JSX.Element {
  const Icon = ICONS[item.kind];
  const href = itemHref(item);
  return (
    <EntityListRow
      interactive={false}
      wrap="all"
      leading={<Icon aria-hidden="true" className="text-on-surface-variant size-5" />}
      title={
        href === null ? (
          <span className="wrap-anywhere whitespace-pre-line">{item.text}</span>
        ) : (
          <a
            href={href}
            data-native-navigation=""
            {...(item.kind === 'url'
              ? { target: '_blank', rel: 'noreferrer' }
              : { download: item.title })}
            className="wrap-anywhere underline underline-offset-2"
          >
            {item.title}
          </a>
        )
      }
      subtitle={itemDetail(item)}
      trailing={<ContextItemMenu item={item} state={state} />}
    />
  );
}

/** Props for {@link ContextForm}. */
interface ContextFormProps {
  readonly state: WorkContextState;
}

/** Paste a note or link, or choose a file; each joins the list above as it is added. */
function ContextForm({ state }: ContextFormProps): JSX.Element {
  const [value, setValue] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const text = value.trim();
  const canAdd = state.context?.canAdd ?? false;
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (text === '') return;
        state.addText(text, () => {
          setValue('');
        });
      }}
    >
      <DialogBody className="flex flex-col gap-4">
        <ContextItems state={state} />
        {canAdd ? (
          <Field label="Note or link">
            <Textarea
              rows={3}
              value={value}
              maxLength={TEXT_LIMIT}
              onChange={(event) => {
                setValue(event.target.value);
              }}
            />
          </Field>
        ) : null}
      </DialogBody>
      {canAdd ? (
        <DialogFooter>
          <input
            ref={fileInput}
            type="file"
            aria-label="File to add"
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) state.addFile(file);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={state.adding}
            onClick={() => fileInput.current?.click()}
          >
            Choose file
          </Button>
          <Button type="submit" disabled={text === '' || state.adding}>
            Add
          </Button>
        </DialogFooter>
      ) : null}
    </form>
  );
}

/** What the work already has, or why that could not be shown. */
function ContextItems({ state }: ContextFormProps): JSX.Element | null {
  const { context } = state;
  if (state.failed && !context) {
    return (
      <div className="flex items-center justify-between gap-3">
        <Text token="body-medium">Could not load the context.</Text>
        <Button type="button" variant="secondary" onClick={state.retry}>
          Try again
        </Button>
      </div>
    );
  }
  if (!context) return null;
  if (context.items.length === 0) {
    return context.canAdd ? null : <Text token="body-medium">No context was added.</Text>;
  }
  return (
    <EntityList aria-label="Context" tone="tonal">
      {context.items.map((item) => (
        <ContextItemRow key={item.id} item={item} state={state} />
      ))}
    </EntityList>
  );
}

/** Props for {@link WorkContextDialog}. */
export interface WorkContextDialogProps {
  readonly target: ContextTarget;
  readonly title: string;
  readonly agentName: string;
  /** Whether people other than the reader can see this work. */
  readonly shared: boolean;
  readonly onClose: () => void;
}

/** The context of one piece of work: what it has, and a way to add more. */
export function WorkContextDialog({
  target,
  title,
  agentName,
  shared,
  onClose,
}: WorkContextDialogProps): JSX.Element {
  const state = useWorkContext(target);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Context for “{title}”</DialogTitle>
          <DialogDescription>
            {shared
              ? `${agentName} and anyone who can see the task can read this.`
              : `Only you and ${agentName} can read this.`}{' '}
            This context is deleted when the work ends.
          </DialogDescription>
        </DialogHeader>
        <ContextForm state={state} />
      </DialogContent>
    </Dialog>
  );
}
