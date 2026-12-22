/** Short-lived context people and agents hand to a piece of agent work while it runs. */
import { z } from 'zod';

/** The longest pasted text one item holds. */
export const SESSION_CONTEXT_TEXT_LIMIT = 50_000;
/** The most items one piece of work holds at once. */
export const SESSION_CONTEXT_ITEM_LIMIT = 20;

const title = z.string().trim().min(1).max(200);
const text = z.string().trim().min(1).max(SESSION_CONTEXT_TEXT_LIMIT);
const url = z.url({ protocol: /^https?$/ }).max(2_000);

/** The work an item belongs to: a Docket agent session, or a task claimed from the work queue. */
export const SessionContextTarget = z.object({
  kind: z.enum(['session', 'claim']),
  id: z.string().min(1).describe('The agent session id or the work claim id.'),
});
/** One {@link SessionContextTarget}. */
export type SessionContextTarget = z.infer<typeof SessionContextTarget>;

/** What to hand over: pasted text or a web link. Files are uploaded separately. */
export const SessionContextContent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text, title: title.optional() }),
  z.object({ kind: z.literal('url'), url, title: title.optional() }),
]);
/** One {@link SessionContextContent}. */
export type SessionContextContent = z.infer<typeof SessionContextContent>;

/** The request that adds text or a link to a piece of work. */
export const SessionContextCreate = z.object({
  target: SessionContextTarget,
  content: SessionContextContent,
});
/** One {@link SessionContextCreate}. */
export type SessionContextCreate = z.infer<typeof SessionContextCreate>;

/** An uploaded file's name, type and size. */
export const SessionContextFile = z.object({
  name: z.string(),
  mimeType: z.string(),
  byteSize: z.int().nonnegative(),
});
/** One {@link SessionContextFile}. */
export type SessionContextFile = z.infer<typeof SessionContextFile>;

/** One item of context as its readers see it. */
export const SessionContextItemOut = z.object({
  id: z.string(),
  kind: z.enum(['text', 'url', 'file']),
  title: z.string(),
  text: z.string().nullable(),
  url: z.string().nullable(),
  file: SessionContextFile.nullable(),
  addedBy: z.string().nullable().describe('Who added it, when they still exist.'),
  createdAt: z.iso.datetime(),
  attachmentId: z
    .string()
    .nullable()
    .describe('The task resource this item was saved as, or null while it is temporary.'),
});
/** One {@link SessionContextItemOut}. */
export type SessionContextItemOut = z.infer<typeof SessionContextItemOut>;

/** Everything handed to one piece of work, and what the caller may do with it. */
export const SessionContextOut = z.object({
  items: z.array(SessionContextItemOut),
  canAdd: z.boolean().describe('False once the work has ended or for a reader.'),
  canSave: z.boolean().describe('True when the work has a task the caller can add resources to.'),
});
/** One {@link SessionContextOut}. */
export type SessionContextOut = z.infer<typeof SessionContextOut>;
