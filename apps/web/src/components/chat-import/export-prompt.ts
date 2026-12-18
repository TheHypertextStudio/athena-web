/**
 * The prompt Import from a chatbot copies: Docket's one export prompt, narrowed to a topic when the
 * person names one.
 */
import { CHAT_IMPORT_PROMPTS, type ChatImportPrompt } from '@docket/work/chat-import-prompts';

/**
 * The export prompt.
 *
 * @returns the first generated prompt.
 * @throws {Error} When the generated prompt list is empty, which the prompts test prevents.
 */
export function exportPrompt(): ChatImportPrompt {
  const prompt = CHAT_IMPORT_PROMPTS[0];
  if (!prompt) throw new Error('Import from a chatbot has no export prompt.');
  return prompt;
}

/**
 * The text to copy into the chatbot.
 *
 * @param topic - What the person typed in the topic field. Blank brings over the whole
 *   conversation.
 * @returns the export prompt, led by a line that limits it to the topic when there is one.
 */
export function exportPromptText(topic: string): string {
  const { text } = exportPrompt();
  const trimmed = topic.trim();
  if (trimmed.length === 0) return text;
  return `Only export what this conversation said about this topic, and leave out the rest: ${trimmed}\n\n${text}`;
}
