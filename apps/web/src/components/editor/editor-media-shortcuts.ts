/** Extracted keyboard and file-drop handlers keeping `FreeformTextEditor` compact. */
import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import type { RefObject } from 'react';

import { DOCUMENT_FIGURE_NODE } from './document-figure-extension';
import { DOCUMENT_MEDIA_NODE } from './document-media-extension';

/** Inputs for {@link handleFreeformDrop}. */
export interface FreeformDropOptions {
  readonly view: EditorView;
  readonly event: DragEvent;
  readonly insertFigures: (files: readonly File[], position?: number) => boolean;
  readonly insertMedia: (files: readonly File[], position?: number) => boolean;
}

/** Route dropped image files to figures and non-image files to inline media/file cards. */
export function handleFreeformDrop({
  view,
  event,
  insertFigures,
  insertMedia,
}: FreeformDropOptions): boolean {
  const transfer = event.dataTransfer;
  if (!transfer || !Array.from(transfer.types).includes('Files')) return false;
  const allFiles = Array.from(transfer.files);
  if (allFiles.length === 0) return false;
  const imageFiles = allFiles.filter((file) => file.type.startsWith('image/'));
  const mediaFiles = allFiles.filter((file) => !file.type.startsWith('image/'));
  const coordinates = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const position = coordinates?.pos ?? view.state.selection.from;
  const handledImages = imageFiles.length > 0 && insertFigures(imageFiles, position);
  const handledMedia = mediaFiles.length > 0 && insertMedia(mediaFiles, position);
  if (!handledImages && !handledMedia) return false;
  event.preventDefault();
  return true;
}

/** Focus the active table, figure, or media toolbar when the author presses Alt+F10. */
export function focusActiveBlockToolbar(
  editor: Editor | null,
  tableControlsRef: RefObject<HTMLDivElement | null>,
  event: KeyboardEvent,
): boolean {
  if (!event.altKey || event.key !== 'F10' || !editor) return false;
  if (editor.isActive('table')) {
    const control = tableControlsRef.current?.querySelector<HTMLElement>('button:not(:disabled)');
    if (control) {
      event.preventDefault();
      control.focus();
      return true;
    }
  }
  const selector = editor.isActive(DOCUMENT_FIGURE_NODE)
    ? '[data-docket-figure][data-selected="true"] [data-figure-toolbar] button:not(:disabled)'
    : editor.isActive(DOCUMENT_MEDIA_NODE)
      ? '[data-docket-media][data-selected="true"] [role="toolbar"] button:not(:disabled)'
      : null;
  if (!selector) return false;
  const control = editor.view.dom.querySelector<HTMLElement>(selector);
  if (!control) return false;
  event.preventDefault();
  control.focus();
  return true;
}

/** Pick the highest-priority polite screen-reader announcement for editor uploads and links. */
export function resolveEditorAnnouncement(
  figureAnnouncement: string,
  mediaAnnouncement: string,
  linkOffer: unknown,
): string {
  if (figureAnnouncement !== '') return figureAnnouncement;
  if (mediaAnnouncement !== '') return mediaAnnouncement;
  return linkOffer === undefined ? '' : 'Link pasted. Press Tab to turn the link into a chip.';
}

/** Build the accessibility attributes applied to ProseMirror's editable root element. */
export function editorTextboxAttributes(
  readOnly: boolean,
  disabled: boolean,
  ariaLabel: string,
): Record<string, string> {
  if (readOnly) return { role: 'document' };
  return {
    ...(!disabled ? { 'aria-keyshortcuts': 'Alt+F10' } : {}),
    'aria-label': ariaLabel,
    'aria-multiline': 'true',
    role: 'textbox',
  };
}
