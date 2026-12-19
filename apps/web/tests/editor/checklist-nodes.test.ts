import { Editor } from '@tiptap/core';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';

import { TaskItem, TaskList } from '../../src/components/editor/checklist-nodes';
import { installProseMirrorLayoutShims } from './prosemirror-jsdom';

installProseMirrorLayoutShims();

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function marked(markdown: string): Element[] {
  editor = new Editor({
    element: document.createElement('div'),
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown.configure({ markedOptions: { gfm: true, breaks: false } }),
    ],
    content: markdown,
    contentType: 'markdown',
  });
  return [...editor.view.dom.querySelectorAll('[data-collateral-subset]')];
}

describe('acceptance criteria marker', () => {
  it('marks the checklist under the Acceptance criteria heading and nothing else', () => {
    const found = marked(
      [
        '## Approach',
        '',
        '- [ ] Draft the plan',
        '',
        '## Acceptance criteria',
        '',
        '- [x] Columns match the import template',
        '- [ ] Large workspaces export in under 30 seconds',
      ].join('\n'),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.getAttribute('data-collateral-subset')).toBe('acceptance-criteria');
    expect(found[0]?.getAttribute('data-type')).toBe('taskList');
    expect(found[0]?.textContent).toContain('Columns match the import template');
    expect(found[0]?.textContent).not.toContain('Draft the plan');
  });

  it('leaves a brief without that section unmarked', () => {
    expect(marked('## Acceptance criteria\n\nThe export works.\n\n- [ ] Ship it')).toHaveLength(0);
  });
});
