'use client';

import { Button, Switch } from '@docket/ui/primitives';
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
      {/* "Create more" changes what the Create button does next, so the two sit together. */}
      <div className="ml-auto flex items-center gap-4">
        {continuation ? (
          <label className="text-on-surface-variant text-label-large inline-flex items-center gap-2 whitespace-nowrap">
            <Switch
              checked={continuation.checked}
              disabled={editDisabled}
              onCheckedChange={continuation.onCheckedChange}
            />
            Create more
          </label>
        ) : null}
        <Button
          type="submit"
          form={formId}
          disabled={creating || !canSubmit}
          aria-busy={creating}
          className="disabled:bg-surface-container-highest disabled:text-on-surface-variant disabled:opacity-100"
        >
          {creating ? 'Creating…' : submitLabel}
        </Button>
      </div>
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
