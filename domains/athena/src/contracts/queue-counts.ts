/** Wire contracts for how much personal Athena work sits in each lane. */
import { z } from 'zod';

/** Counts for the three personal Athena work lanes. */
export const AthenaQueueCounts = z
  .object({
    needsYou: z.number().int().nonnegative().describe('Sessions awaiting user input or approval.'),
    working: z.number().int().nonnegative().describe('Pending or actively running sessions.'),
    finished: z.number().int().nonnegative().describe('Completed, failed, or canceled sessions.'),
  })
  .meta({ id: 'AthenaQueueCounts', description: 'Personal Athena work counts by queue lane.' });
/** Athena queue-count value. */
export type AthenaQueueCounts = z.infer<typeof AthenaQueueCounts>;

/** Compact counts used by the ambient pulse without loading private session history. */
export const AthenaPulseOut = z
  .object({
    needsYou: z.number().int().nonnegative().describe('Sessions awaiting owner input.'),
    working: z.number().int().nonnegative().describe('Pending or actively running sessions.'),
  })
  .strict()
  .meta({ id: 'AthenaPulseOut', description: 'Compact personal Athena pulse counts.' });
/** Personal Athena pulse value. */
export type AthenaPulseOut = z.infer<typeof AthenaPulseOut>;
