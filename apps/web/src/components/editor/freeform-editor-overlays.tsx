'use client';

/** Editor overlay controls extracted from `freeform-text.tsx` to keep the core editor concise. */
import { Button } from '@docket/ui/primitives';
import type { Editor } from '@tiptap/react';
import { type JSX, useEffect, useRef } from 'react';

import type { EditorContribution } from './editor-contribution';

/** Props for {@link ContextualInsert}. */
export interface ContextualInsertProps {
  readonly visible: boolean;
  readonly top: number;
  readonly onOpen: () => void;
}

/** Props for {@link EmptyDocumentPrompt}. */
export interface EmptyDocumentPromptProps {
  readonly visible: boolean;
  readonly editor: Editor;
  readonly placeholder: string;
  readonly contributions: readonly EditorContribution[];
}

/**
 * Place the shared block menu beside the empty paragraph that owns the caret.
 *
 * @remarks
 * This is the mouse path to `/`, and its menu holds an image upload plus whatever slash commands a
 * contribution registered. It stays off an empty document: templates are already on the prompt row
 * there, images can be pasted or dropped, and nobody opens a description with a figure. A second
 * control on the one line a blank body has reads as a page action rather than as an insertion here.
 */
export function ContextualInsert({
  visible,
  top,
  onOpen,
}: ContextualInsertProps): JSX.Element | null {
  if (!visible) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-editor-insert=""
      className="absolute right-0 z-10 shrink-0"
      style={{ top }}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onOpen}
    >
      Insert
    </Button>
  );
}

/** The prompt an unwritten body shows on the line the first character will occupy. */
export function EmptyDocumentPrompt({
  visible,
  editor,
  placeholder,
  contributions,
}: EmptyDocumentPromptProps): JSX.Element | null {
  const promptRef = useRef<HTMLDivElement>(null);
  // The prompt is a pointer shortcut into the editor, which keyboard users already reach
  // directly, so it forwards a press on its text without becoming a control itself.
  useEffect(() => {
    const prompt = promptRef.current;
    if (!prompt) return undefined;
    const focusEditor = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest('button, a, [role="menuitem"]')) {
        return;
      }
      event.preventDefault();
      editor.commands.focus('end');
    };
    prompt.addEventListener('mousedown', focusEditor);
    return () => {
      prompt.removeEventListener('mousedown', focusEditor);
    };
  }, [editor, visible]);
  if (!visible) return null;
  return (
    <div
      ref={promptRef}
      data-editor-empty-actions=""
      className="text-on-surface-variant text-body-medium z-10 flex w-fit max-w-full flex-col items-start gap-1.5 self-start"
    >
      <span>{placeholder}</span>
      {contributions.map((contribution) => (
        <span key={contribution.id}>{contribution.renderEmptyAction?.(editor)}</span>
      ))}
    </div>
  );
}
