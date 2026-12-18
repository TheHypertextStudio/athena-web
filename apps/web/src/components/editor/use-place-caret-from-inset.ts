'use client';

import type { Editor } from '@tiptap/core';
import { type RefObject, useEffect } from 'react';

/**
 * Put a caret wherever the reader presses, including the editing surface's own inset.
 *
 * @remarks
 * A host paints the surface and pads it, so its inset is part of the box a reader sees as the
 * writing area — and every click that landed there used to do nothing at all. Resolving the
 * click through `posAtCoords` is what makes that safe: the caret goes to the position nearest
 * the pointer, so clicking beside the first line lands on the first line. An earlier attempt
 * focused the document's end instead, which scrolled a long body to the bottom and threw away a
 * caret the reader had already placed; that is the behavior this must not bring back. The
 * surface is not a control (the editor inside it is), so it listens natively for presses that
 * land on the inset itself.
 *
 * @param surfaceRef - The padded surface around the editor.
 * @param editor - The editor to place the caret in, once it exists.
 * @param isEditingEnabled - Whether a press may place a caret at all.
 */
export function usePlaceCaretFromInset(
  surfaceRef: RefObject<HTMLDivElement | null>,
  editor: Editor | null,
  isEditingEnabled: boolean,
): void {
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !editor) return undefined;
    const placeCaret = (event: MouseEvent): void => {
      if (!isEditingEnabled || event.target !== surface) return;
      event.preventDefault();
      try {
        // Clamp into the content box before asking. `posAtCoords` answers null for a point
        // outside it, and the inset is entirely outside it — so asking with the raw coordinates
        // returns nothing for exactly the clicks this handler exists to serve. Clamping keeps
        // the axis the reader aimed with: a click level with the first line stays level with it.
        const content = editor.view.dom.getBoundingClientRect();
        const found = editor.view.posAtCoords({
          left: Math.min(Math.max(event.clientX, content.left + 1), content.right - 1),
          top: Math.min(Math.max(event.clientY, content.top + 1), content.bottom - 1),
        });
        if (found) {
          editor.chain().focus().setTextSelection(found.pos).run();
          return;
        }
        editor.commands.focus(event.clientY < content.top ? 'start' : 'end');
      } catch {
        // `posAtCoords` reads layout, which a test environment does not have. Focusing without a
        // position is still better than swallowing the click.
        editor.commands.focus();
      }
    };
    surface.addEventListener('mousedown', placeCaret);
    return () => {
      surface.removeEventListener('mousedown', placeCaret);
    };
  }, [surfaceRef, editor, isEditingEnabled]);
}
