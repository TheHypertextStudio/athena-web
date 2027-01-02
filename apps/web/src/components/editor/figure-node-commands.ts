/** What the controls on one figure block do to the document. */
import type { NodeViewProps } from '@tiptap/core';
import type { RefObject } from 'react';

import type { DocumentFigureActions } from './document-figure-node-view';

/** Options for {@link figureNodeCommands}. */
export interface FigureNodeCommandsOptions {
  readonly editor: NodeViewProps['editor'];
  readonly getPos: NodeViewProps['getPos'];
  readonly deleteNode: NodeViewProps['deleteNode'];
  readonly actions: DocumentFigureActions | null;
  readonly uploadId: string;
  readonly figureRef: RefObject<HTMLElement | null>;
}

/** The commands a figure's toolbar, picture, and failure banner share. */
export interface FigureNodeCommands {
  readonly focusFigure: () => void;
  readonly remove: () => void;
  readonly retry: () => void;
  readonly replace: (file: File | undefined) => void;
}

/** Build the commands for one figure node. */
export function figureNodeCommands(options: FigureNodeCommandsOptions): FigureNodeCommands {
  const { editor, getPos, deleteNode, actions, uploadId, figureRef } = options;
  const position = (): number | null => {
    const value = getPos();
    return typeof value === 'number' ? value : null;
  };
  return {
    focusFigure: () => {
      const at = position();
      if (at !== null) editor.commands.setNodeSelection(at);
      figureRef.current?.focus();
    },
    remove: () => {
      actions?.forget(uploadId);
      deleteNode();
    },
    retry: () => {
      actions?.retry(uploadId);
    },
    replace: (file) => {
      const at = position();
      if (file === undefined || at === null) return;
      actions?.replace(at, file);
    },
  };
}
