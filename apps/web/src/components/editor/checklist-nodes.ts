'use client';

/**
 * `components/editor/checklist-nodes` — the editor's checklist nodes, with the brief's
 * acceptance-criteria checklist named for release captures.
 *
 * @remarks
 * `TaskItem` is Tiptap's own. `TaskList` is Tiptap's own plus one decoration plugin.
 *
 * Release captures show a task brief's acceptance criteria on their own. The brief is a ProseMirror
 * document, so React cannot put an attribute on one of its lists, and an attribute written into
 * the editor's DOM by hand would be undone on the next transaction. A node decoration is the
 * editor's own way to add one.
 *
 * The plugin marks the first checklist that directly follows a heading reading "Acceptance
 * criteria", which is how the product's brief templates spell that section. The heading stays
 * unmarked: a decoration can annotate a node but cannot wrap two of them. The attribute draws
 * nothing and nothing reads it but the capture tool.
 *
 * @see {@link ./freeform-text} for the editor that registers it.
 */
import { TaskItem, TaskList as BaseTaskList } from '@tiptap/extension-list';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { COLLATERAL_PART_ATTRIBUTE } from '@/lib/collateral';

/** The heading text that opens the section, compared without case or surrounding space. */
const SECTION_HEADING = 'acceptance criteria';

/**
 * Find the acceptance-criteria checklist's position.
 *
 * @param doc - The editor document.
 * @returns the checklist's start and end, or `null` when the brief has none.
 */
export function acceptanceCriteriaRange(
  doc: ProseMirrorNode,
): { readonly from: number; readonly to: number } | null {
  let offset = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const child = doc.child(index);
    const previous = index > 0 ? doc.child(index - 1) : null;
    if (
      child.type.name === 'taskList' &&
      previous?.type.name === 'heading' &&
      previous.textContent.trim().toLowerCase() === SECTION_HEADING
    ) {
      return { from: offset, to: offset + child.nodeSize };
    }
    offset += child.nodeSize;
  }
  return null;
}

/** The marker plugin's key. */
const markerKey = new PluginKey<DecorationSet>('acceptanceCriteriaMarker');

/** Decorate the acceptance-criteria checklist with the capture region's attribute. */
function acceptanceCriteriaMarker(): Plugin<DecorationSet> {
  return new Plugin({
    key: markerKey,
    props: {
      decorations(state) {
        const range = acceptanceCriteriaRange(state.doc);
        if (range === null) return DecorationSet.empty;
        return DecorationSet.create(state.doc, [
          Decoration.node(range.from, range.to, {
            [COLLATERAL_PART_ATTRIBUTE]: 'acceptance-criteria',
          }),
        ]);
      },
    },
  });
}

/** Tiptap's checklist node, carrying the acceptance-criteria marker. */
export const TaskList = BaseTaskList.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), acceptanceCriteriaMarker()];
  },
});

export { TaskItem };
