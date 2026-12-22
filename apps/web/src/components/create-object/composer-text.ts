/** The typed text a composer can hand to another composer, whatever kind each one creates. */
export interface ComposerText {
  /** The object's title or name. */
  readonly title: string;
  /** The one-line summary; tasks have none. */
  readonly summary: string;
  /** The Markdown description. */
  readonly description: string;
}

/** Text for a composer that opens empty. */
export const EMPTY_COMPOSER_TEXT: ComposerText = { title: '', summary: '', description: '' };

/** Whether anything has been typed. */
export function hasComposerText(text: ComposerText): boolean {
  return [text.title, text.summary, text.description].some((value) => value.trim().length > 0);
}

/** The draft fields shared by every kind that has a name and a summary rather than a title. */
export interface NamedDraftText {
  name: string;
  summary: string;
  description: string;
}

/** Turn composer text into the fields of a project, initiative, or program draft. */
export function namedDraftText(text: ComposerText = EMPTY_COMPOSER_TEXT): NamedDraftText {
  return { name: text.title, summary: text.summary, description: text.description };
}
