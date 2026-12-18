/** The prompt Import from a chatbot copies: Docket's one export prompt. */
import { CHAT_IMPORT_PROMPTS } from '@docket/work/chat-import-prompts';

/**
 * The text to copy into the chatbot.
 *
 * @returns the export prompt's text.
 * @throws {Error} When the generated prompt list is empty, which the prompts test prevents.
 */
export function exportPromptText(): string {
  const prompt = CHAT_IMPORT_PROMPTS[0];
  if (!prompt) throw new Error('Import from a chatbot has no export prompt.');
  return prompt.text;
}
