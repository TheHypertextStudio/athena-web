/** The prompts Import from chat offers are exactly the versioned files, and they parse back. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseDocketImport } from '../src/contracts/chat-import';
import { CHAT_IMPORT_PROMPTS } from '../src/generated/chat-import-prompts';

const dir = fileURLToPath(new URL('../prompts/chat-import/', import.meta.url));

/** The copy text of one prompt file: everything after its front matter. */
function body(name: string): string {
  const source = readFileSync(dir + name, 'utf8');
  return source.replace(/^---\n[\s\S]*?\n---\n\n/, '').trimEnd() + '\n';
}

describe('chat import prompts', () => {
  it('offers one prompt per versioned file, with the file’s exact text', () => {
    const files = readdirSync(dir).filter((name) => name.endsWith('.md'));
    expect(CHAT_IMPORT_PROMPTS.map((prompt) => `${prompt.id}.md`).sort()).toEqual(files.sort());
    for (const prompt of CHAT_IMPORT_PROMPTS) {
      expect(prompt.text).toBe(body(`${prompt.id}.md`));
    }
  });

  it('offers the whole-conversation, one-topic and research-thread variants', () => {
    expect(CHAT_IMPORT_PROMPTS.map((prompt) => prompt.id)).toEqual([
      'whole-conversation',
      'one-topic',
      'research-thread',
    ]);
  });

  it('does not itself contain a block the importer would read', () => {
    for (const prompt of CHAT_IMPORT_PROMPTS) {
      expect(parseDocketImport(prompt.text).kind).toBe('prose');
    }
  });
});
