/** `@docket/api` — the claimed task the work queue answers with. */
import { SessionContextItemOut } from '@docket/athena/session-context-contract';
import { z } from 'zod';

/** The claimed task, as `next_work` returns it. */
export const ClaimedWork = z.object({
  claimId: z.string(),
  taskId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  priority: z.string(),
  dueDate: z.string().nullable(),
  claimedAt: z.string(),
  expiresAt: z.string(),
  renewed: z.boolean().describe('True when this session already held the claim.'),
});
/** One {@link ClaimedWork}. */
export type ClaimedWork = z.infer<typeof ClaimedWork>;

/** How many tasks an empty queue left out for want of a description. */
const NeedDescription = z
  .number()
  .int()
  .describe(
    'When work is null: open tasks not offered because they have no description, up to 50.',
  );

/** `next_work`'s answer: the claimed task, or none when the queue is empty. */
export const NextWorkResult = z.object({
  work: ClaimedWork.nullable(),
  needDescription: NeedDescription,
});
/** One {@link NextWorkResult}. */
export type NextWorkResult = z.infer<typeof NextWorkResult>;

/** A claimed task with its context. */
export const ClaimedWorkWithContext = ClaimedWork.extend({
  context: z
    .array(SessionContextItemOut)
    .describe('Notes, links and files added to this work. Deleted when the claim closes.'),
});

/** The queue's answer with context: the claimed task, or none when the queue is empty. */
export const NextWorkWithContext = z.object({
  work: ClaimedWorkWithContext.nullable(),
  needDescription: NeedDescription,
});
/** One {@link NextWorkWithContext}. */
export type NextWorkWithContext = z.infer<typeof NextWorkWithContext>;
