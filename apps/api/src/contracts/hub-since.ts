/**
 * `domain packages` — Hub Since DTOs: what changed for the caller since they last looked.
 *
 * @remarks
 * Since is the one answer to "what changed for me". It reads the events that concern the caller
 * (`event_recipient`, the same relevance the live stream uses), groups them into one story per
 * subject with the narrated day's shared grouping, and ranks the stories by consequence. Its
 * read marker lives on the server so every device agrees on where the person left off. It is
 * deliberately not the workspace record (`/hub/stream`), the audit log (`/hub/activity`), or the
 * person's own day (`/hub/highlights`): those answer different questions.
 */
import { z } from 'zod';

import { CanonicalEntityKind } from '@docket/connections/event-contract';
import { OrganizationId } from '@docket/identity-access/ids';
import { StreamEventOut, StreamRelevance } from './stream';

/** The health a status Update most recently set on a story's subject. */
export const SinceHealth = z
  .enum(['on_track', 'at_risk', 'off_track'])
  .describe('The health the latest status Update in the window set on the subject.');

/** One story: everything that happened to one subject in the window. */
export const HubSinceStoryOut = z
  .object({
    key: z.string().describe('Stable identity of the story within this window.'),
    organizationId: OrganizationId.describe('The workspace the subject belongs to.'),
    subject: z
      .object({
        kind: CanonicalEntityKind.nullable().describe('What kind of thing the subject is.'),
        docketId: z.string().nullable().describe('The Docket record id, when it is one.'),
        title: z.string().describe('The subject in words.'),
      })
      .describe('What the story is about.'),
    headline: z
      .string()
      .describe(
        'What happened most recently, in the event’s own words: its first sentence, at most about 64 characters.',
      ),
    relevance: StreamRelevance.describe(
      'The strongest reason any event in the story reached the caller.',
    ),
    health: SinceHealth.nullable().describe(
      'Health set by a status Update in the window, or null.',
    ),
    risk: z
      .boolean()
      .describe(
        'Whether the story reads as a risk: an off-track or at-risk Update, or an agent that failed or is blocked.',
      ),
    latestAt: z.string().describe('ISO-8601 instant of the newest event.'),
    eventCount: z.number().int().positive().describe('How many events the story holds.'),
    events: z
      .array(StreamEventOut)
      .describe(
        'The substantive events, newest first, at most 12, so a person can check the record.',
      ),
  })
  .meta({
    id: 'HubSinceStory',
    description: 'Everything that happened to one subject since the caller looked.',
  });
/** Since story value. */
export type HubSinceStoryOut = z.infer<typeof HubSinceStoryOut>;

/** What changed for the caller since they last looked. */
export const HubSinceOut = z
  .object({
    since: z
      .string()
      .describe(
        'ISO-8601 start of the window: the read marker, or a day ago before the first read.',
      ),
    seenThrough: z.string().nullable().describe('The read marker, or null before the first read.'),
    newest: z
      .string()
      .nullable()
      .describe('ISO-8601 instant of the newest event in the window; send it to mark Since read.'),
    eventCount: z
      .number()
      .int()
      .nonnegative()
      .describe('How many events concern the caller in the window.'),
    items: z
      .array(HubSinceStoryOut)
      .describe(
        'Stories ranked by consequence: what halts on the caller, then mentions and owned work, with risks raised; at most `limit`.',
      ),
    total: z.number().int().nonnegative().describe('How many stories there are in all.'),
  })
  .meta({ id: 'HubSinceOut', description: 'What changed for the caller since they last looked.' });
/** Since value. */
export type HubSinceOut = z.infer<typeof HubSinceOut>;

/** Query for Since. */
export const HubSinceQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe('The most stories to return; `total` still counts every one.'),
});

/** Mark Since read through an instant. */
export const HubSinceSeenIn = z
  .object({
    seenThrough: z.iso
      .datetime({ offset: true })
      .describe('Mark everything up to this instant read; normally the `newest` Since returned.'),
  })
  .meta({ id: 'HubSinceSeenIn', description: 'How far the caller has read Since.' });

/** The read marker after an update. */
export const HubSinceSeenOut = z
  .object({
    seenThrough: z
      .string()
      .describe('The marker now stored. It never moves backward, and never past the present.'),
  })
  .meta({ id: 'HubSinceSeenOut', description: 'The stored Since read marker.' });
