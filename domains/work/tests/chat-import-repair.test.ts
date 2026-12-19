import { describe, expect, it } from 'vitest';

import { parseDocketImport } from '../src/contracts/chat-import';
import { repairDocketImport } from '../src/chat-import-repair';

/** A chatbot reply whose export block holds `block`. */
function reply(block: unknown): string {
  return `Here is the export.\n\n\`\`\`docket-import\n${JSON.stringify(block, null, 2)}\n\`\`\``;
}

function repaired(block: unknown) {
  const result = repairDocketImport(reply(block));
  if (result === null) throw new Error('expected a repair');
  return result;
}

describe('repairDocketImport', () => {
  it('returns a block the importer accepts, keeping what was already right', () => {
    const result = repaired({
      format: 'docket-import/1',
      title: 'Beta launch',
      items: [
        { id: 'p1', kind: 'project', title: 'Prepare the closed beta' },
        {
          id: 't1',
          kind: 'task',
          title: 'Write the invite email',
          parent: 'p1',
          due: '2027-01-08',
        },
        { id: 't2', kind: 'task', title: '', parent: 'p1' },
      ],
    });
    expect(parseDocketImport(reply(result.value)).kind).toBe('block');
    expect(result.value.title).toBe('Beta launch');
    expect(result.value.items[1]).toEqual({
      id: 't1',
      kind: 'task',
      title: 'Write the invite email',
      parent: 'p1',
      due: '2027-01-08',
    });
    expect(result.checks['t1']).toBeUndefined();
  });

  it('takes a missing title from the description, and says so', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { id: 't1', kind: 'task', description: '## Draft the FAQ page\n\nCover pricing.' },
        { id: 't2', kind: 'task' },
      ],
    });
    expect(result.value.items[0]?.title).toBe('Draft the FAQ page');
    expect(result.checks['t1']).toEqual([
      {
        field: 'title',
        note: 'The chatbot gave no title, so this one is from the description. Edit it if it doesn’t fit.',
      },
    ]);
    expect(result.value.items[1]?.title).toBe('Untitled task');
    expect(result.checks['t2']).toEqual([
      { field: 'title', note: 'The chatbot gave no title. Add one.' },
    ]);
  });

  it('drops a due date that is not a date and quotes it in the check', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { id: 't1', kind: 'task', title: 'Send invites', due: 'next Friday' },
        { id: 't2', kind: 'task', title: 'Close survey', due: '2027-02-30' },
      ],
    });
    expect(result.value.items[0]).not.toHaveProperty('due');
    expect(result.checks['t1']).toEqual([
      { field: 'dueDate', note: 'The chatbot’s due date, “next Friday”, isn’t a date. Set one.' },
    ]);
    expect(result.checks['t2']?.[0]?.field).toBe('dueDate');
  });

  it('reads an item other items name as their project as a project, and guesses task otherwise', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { id: 'p1', title: 'Outreach' },
        { id: 't1', kind: 'task', title: 'Call donors', parent: 'p1' },
        { id: 'x', kind: 'epic', title: 'Something' },
      ],
    });
    expect(result.value.items.map((item) => item.kind)).toEqual(['project', 'task', 'task']);
    expect(result.checks['p1']).toBeUndefined();
    expect(result.value.items[1]?.parent).toBe('p1');
    expect(result.checks['x']).toEqual([
      {
        field: 'kind',
        note: 'The chatbot didn’t say what this is, so it’s a task. If it’s a project, delete it and add a project.',
      },
    ]);
  });

  it('leaves a task whose project is missing or is a task with the loose tasks', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { id: 't1', kind: 'task', title: 'One', parent: 'p9' },
        { id: 't2', kind: 'task', title: 'Two', parent: 't1' },
        { id: 'p1', kind: 'project', title: 'Projects have no parent', parent: 'p2' },
      ],
    });
    expect(result.value.items.every((item) => item.parent === undefined)).toBe(true);
    expect(result.checks['t1']).toEqual([
      {
        field: 'placement',
        note: 'The chatbot put this in a project it didn’t include, so it’s in Tasks from chat. Drag it to the right project.',
      },
    ]);
    expect(result.checks['t2']).toEqual([
      {
        field: 'placement',
        note: 'The chatbot put this under another task, so it’s in Tasks from chat. Drag it to the right project.',
      },
    ]);
    expect(result.checks['p1']).toBeUndefined();
  });

  it('drops dependencies that cannot link and breaks loops, noting each', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { id: 'p1', kind: 'project', title: 'P' },
        { id: 'a', kind: 'task', title: 'A', dependsOn: ['b', 'ghost', 'a', 'p1'] },
        { id: 'b', kind: 'task', title: 'B', dependsOn: ['a'] },
      ],
    });
    expect(parseDocketImport(reply(result.value)).kind).toBe('block');
    expect(result.value.items[1]?.dependsOn).toEqual(['b']);
    expect(result.checks['a']).toEqual([
      {
        field: 'dependencies',
        note: 'The chatbot made this wait on an item it didn’t include, so that link was removed. Add the right link if there is one.',
      },
      {
        field: 'dependencies',
        note: 'A task can only wait on another task, so the chatbot’s link to a project was removed. Add the right link if there is one.',
      },
    ]);
    expect(result.value.items[2]).not.toHaveProperty('dependsOn');
    expect(result.checks['b']).toEqual([
      {
        field: 'dependencies',
        note: 'The chatbot’s links ran in a circle, so one was removed. Check what this waits on.',
      },
    ]);
  });

  it('gives missing and repeated ids fresh ones that collide with nothing', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        { kind: 'task', title: 'No id' },
        { id: 't1', kind: 'task', title: 'First' },
        { id: 't1', kind: 'task', title: 'Second' },
        { id: 'item-1', kind: 'task', title: 'Already item-1' },
        { id: 'c', kind: 'task', title: 'Waits on t1', dependsOn: 't1' },
      ],
    });
    const ids = result.value.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['item-1-2', 't1', 't1-2', 'item-1', 'c']);
    expect(result.value.items[4]?.dependsOn).toEqual(['t1']);
  });

  it('keeps an unreadable estimate in the description and tidies labels and extra keys', () => {
    const result = repaired({
      format: 'docket-import/1',
      items: [
        {
          id: 't1',
          kind: 'task',
          title: 'Write copy',
          description: 'For the landing page.',
          estimateMinutes: 'two hours',
          labels: 'Writing',
          owner: 'Sam',
        },
      ],
    });
    expect(result.value.items[0]).toEqual({
      id: 't1',
      kind: 'task',
      title: 'Write copy',
      description: 'For the landing page.\n\nEstimate: two hours',
      labels: ['Writing'],
    });
  });

  it('reads a bare list of items as the block', () => {
    const result = repaired([{ id: 't1', kind: 'task', title: 'Alone' }]);
    expect(result.value.items).toHaveLength(1);
  });

  it('has nothing to repair without a block, without JSON, or without items', () => {
    expect(repairDocketImport('Just some notes.')).toBeNull();
    expect(repairDocketImport('```docket-import\n{ "items": [ \n```')).toBeNull();
    expect(repairDocketImport(reply({ format: 'docket-import/1', items: [] }))).toBeNull();
    expect(repairDocketImport(reply({ format: 'docket-import/1', items: ['a', 3] }))).toBeNull();
  });
});
