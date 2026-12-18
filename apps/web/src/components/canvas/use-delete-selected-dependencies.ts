'use client';

import type { Edge, Node } from '@xyflow/react';
import { type RefObject, useEffect } from 'react';

import { isCanvasEditableTarget } from './canvas-keyboard';
import { edgeKind, type GraphInteractionHandlers } from './use-graph-interactions';

/** Inputs for {@link useDeleteSelectedDependencies}. */
export interface DeleteSelectedDependenciesOptions {
  /** The focusable canvas container that Delete bubbles through. */
  readonly container: RefObject<HTMLDivElement | null>;
  /** Whether the canvas accepts edits at all. */
  readonly interactive: boolean;
  /** The rendered nodes; a selected node leaves Delete to the host's object deletion. */
  readonly nodes: readonly Node[];
  /** The rendered edges, whose selected dependencies Delete removes. */
  readonly edges: readonly Edge[];
  /** Remove one dependency edge; without it Delete does nothing here. */
  readonly onDeleteEdge: GraphInteractionHandlers['onDeleteEdge'];
}

/**
 * Delete the selected dependency edges when Delete or Backspace reaches the canvas.
 *
 * @remarks
 * Delete is a shortcut for whatever has focus inside the canvas (an edge, or the canvas after a
 * marquee), so the container listens for it as it bubbles instead of posing as a control.
 * Stopping it here keeps a handled Delete from React's root and from document listeners.
 */
export function useDeleteSelectedDependencies({
  container,
  interactive,
  nodes,
  edges,
  onDeleteEdge,
}: DeleteSelectedDependenciesOptions): void {
  useEffect(() => {
    const element = container.current;
    if (!element) return undefined;
    const handleCanvasKeyDown = (event: KeyboardEvent): void => {
      if (
        !interactive ||
        onDeleteEdge === undefined ||
        isCanvasEditableTarget(event.target) ||
        (event.key !== 'Delete' && event.key !== 'Backspace') ||
        nodes.some(({ selected }) => selected)
      ) {
        return;
      }
      const selectedDependencies = edges.filter(
        (edge) => edge.selected === true && edgeKind(edge) !== 'subtask',
      );
      if (selectedDependencies.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      for (const edge of selectedDependencies) onDeleteEdge(edge);
    };
    element.addEventListener('keydown', handleCanvasKeyDown);
    return () => {
      element.removeEventListener('keydown', handleCanvasKeyDown);
    };
  }, [container, edges, interactive, nodes, onDeleteEdge]);
}
