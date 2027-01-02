'use client';

import { Button } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

import { ComposerClosePrompt, type ComposerClosePromptProps } from './composer-close-prompt';
import { ComposerDraftsChip } from './composer-drafts-chip';
import type { ComposerContinuation } from './composer-shell';
import type { ComposerDraftControls } from './use-composer-draft-persistence';

/** Render ordinary composer actions or the inline discard confirmation. */
export function ComposerActionRow({
  confirmingDiscard,
  onKeepEditing,
  onDiscard,
  drafts,
  draftNoun,
  continuation,
  editDisabled,
  formId,
  creating,
  canSubmit,
  submitLabel,
}: ComposerActionRowProps): JSX.Element {
  if (confirmingDiscard) {
    return (
      <ComposerClosePrompt
        onKeepEditing={onKeepEditing}
        {...closePromptAnswers(drafts, onDiscard)}
      />
    );
  }

  return (
    // A quiet first control is pulled out by its own padding, onto the fields' left edge.
    <div className="flex w-full flex-row items-center gap-2 [&>:first-child:not([type=submit])]:-ml-2">
      {drafts ? (
        <ComposerDraftsChip drafts={drafts} noun={draftNoun} disabled={editDisabled} />
      ) : null}
      {continuation ? (
        <button
          type="button"
          role="switch"
          aria-checked={continuation.checked}
          disabled={editDisabled}
          onClick={() => {
            continuation.onCheckedChange(!continuation.checked);
          }}
          className="text-on-surface-variant hover:bg-surface-container-high text-label-large touch-target mr-auto inline-flex h-8 items-center gap-2 rounded-md px-2 whitespace-nowrap disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className={cn(
              'bg-outline-variant inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors',
              continuation.checked && 'bg-primary justify-end',
            )}
          >
            <span className="bg-surface h-3 w-3 rounded-full" />
          </span>
          Create more
        </button>
      ) : null}
      <Button
        type="submit"
        form={formId}
        disabled={creating || !canSubmit}
        aria-busy={creating}
        className={cn(
          'disabled:bg-surface-container-highest disabled:text-on-surface-variant disabled:opacity-100',
          !continuation && 'ml-auto',
        )}
      >
        {creating ? 'Creating…' : submitLabel}
      </Button>
    </div>
  );
}

/** Props for {@link ComposerActionRow}. */
interface ComposerActionRowProps {
  readonly confirmingDiscard: boolean;
  readonly onKeepEditing: () => void;
  readonly onDiscard: () => void;
  readonly drafts?: ComposerDraftControls | undefined;
  readonly draftNoun: string;
  readonly continuation?: ComposerContinuation | undefined;
  readonly editDisabled: boolean;
  readonly formId: string;
  readonly creating: boolean;
  readonly canSubmit: boolean;
  readonly submitLabel: string;
}

/** Resolve close-prompt actions through saved-draft persistence when it is available. */
function closePromptAnswers(
  drafts: ComposerDraftControls | undefined,
  close: () => void,
): Pick<ComposerClosePromptProps, 'onDiscard' | 'onSave'> {
  if (!drafts) return { onDiscard: close };
  return {
    onDiscard: () => {
      void drafts.onDiscard().then(close);
    },
    onSave: () => {
      void drafts.onKeep().then(close);
    },
  };
}
