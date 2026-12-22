/** Decide which calendar events get baseline tasks, with fixed rules and no model. */
import { z } from 'zod';

/** The kinds of event Docket knows baseline tasks for. */
export const EventTaskCategory = z
  .enum(['meeting', 'external_meeting', 'social_event', 'travel', 'deadline', 'appointment'])
  .meta({ id: 'EventTaskCategory', description: 'A kind of calendar event with baseline tasks.' });
/** A kind of calendar event with baseline tasks. */
export type EventTaskCategory = z.infer<typeof EventTaskCategory>;

/** Events further out than this get their tasks when they come within it. */
export const EVENT_TASK_HORIZON_DAYS = 14;

/** Which rule placed an event in its category, strongest first. */
export type EventTaskRule = 'label' | 'calendar' | 'title' | 'attendees';

/** One person on an event. */
export interface EventTaskAttendee {
  readonly email?: string | null | undefined;
  readonly self?: boolean | undefined;
  readonly responseStatus?: string | null | undefined;
}

/** The event facts the rules read. */
export interface EventTaskFacts {
  readonly title: string;
  readonly description: string | null;
  readonly calendarTitle: string;
  readonly allDay: boolean;
  readonly attendees: readonly EventTaskAttendee[];
  /** The person's own addresses, including every linked account. */
  readonly ownEmails: readonly string[];
}

/** The category an event belongs to and the rule that decided it. */
export interface EventTaskClassification {
  readonly category: EventTaskCategory;
  readonly rule: EventTaskRule;
}

const LABELS: Readonly<Record<string, EventTaskCategory>> = {
  meeting: 'meeting',
  external: 'external_meeting',
  event: 'social_event',
  social: 'social_event',
  fundraiser: 'social_event',
  travel: 'travel',
  deadline: 'deadline',
  appointment: 'appointment',
};
/** The label that keeps an event from ever getting tasks. */
const OPT_OUT_LABEL = 'notasks';
const LABEL = /(?:^|\s)#([a-z]+)\b/gi;

const CALENDAR_WORDS: readonly (readonly [EventTaskCategory, RegExp])[] = [
  ['travel', /\b(?:travel|trips?|flights?)\b/i],
  ['deadline', /\b(?:deadlines?|due dates?)\b/i],
  ['social_event', /\b(?:fundrais(?:ers?|ing)|galas?|social events?)\b/i],
  ['appointment', /\bappointments?\b/i],
];

/** Words that name the event itself. "Train the new hires" is not a trip, so verbs need a place. */
const TITLE_WORDS: readonly (readonly [EventTaskCategory, RegExp])[] = [
  [
    'deadline',
    /\bdeadline\b|\bdue(?: today)?$|\bsubmissions? closes?\b|\bapplications? closes?\b/i,
  ],
  [
    'travel',
    /\bflights?\b|\b(?:train|travel|trip|drive|bus|ferry) (?:to|from)\b|\btravel day\b|\bhotel\b/i,
  ],
  [
    'social_event',
    /\b(?:gala|fundraiser|benefit (?:dinner|concert)|reception|banquet|mixer|meetup|happy hour|networking|wedding|open house)\b|\bconference\b(?! (?:call|room))|(?<!\b(?:third|3rd|first|1st)[- ])\bparty\b/i,
  ],
  [
    'appointment',
    /\b(?:appointment|appt|doctor|dentist|dermatologist|therapist|haircut|annual physical)\b/i,
  ],
];

/** Mail hosts where sharing a domain says nothing about working together. */
const SHARED_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'icloud.com',
  'me.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
]);
/** Google's own addresses for rooms and shared calendars, which are not people. */
const RESOURCE_DOMAIN = /(?:^|\.)calendar\.google\.com$/;

function domainOf(email: string): string {
  return email
    .slice(email.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
}

function matchWords(
  text: string,
  rules: readonly (readonly [EventTaskCategory, RegExp])[],
): EventTaskCategory | null {
  return rules.find(([, words]) => words.test(text))?.[0] ?? null;
}

/** The label a person wrote on the event: a category, an opt-out, or neither. */
function labelled(facts: EventTaskFacts): EventTaskCategory | 'none' | null {
  let category: EventTaskCategory | null = null;
  for (const [, word] of `${facts.title} ${facts.description ?? ''}`.matchAll(LABEL)) {
    const label = word?.toLowerCase() ?? '';
    if (label === OPT_OUT_LABEL) return 'none';
    category ??= LABELS[label] ?? null;
  }
  return category;
}

/** Whether the people on the event make it a meeting, and with whom. */
function byAttendees(facts: EventTaskFacts): EventTaskCategory | null {
  if (facts.allDay) return null;
  const own = new Set(facts.ownEmails.map((email) => email.toLowerCase()));
  const others = facts.attendees.flatMap(({ email, self }) =>
    email && !self && !own.has(email.toLowerCase()) && !RESOURCE_DOMAIN.test(domainOf(email))
      ? [domainOf(email)]
      : [],
  );
  if (others.length === 0) return null;
  const colleagues = new Set(
    [...own].map(domainOf).filter((domain) => !SHARED_MAIL_DOMAINS.has(domain)),
  );
  // Without a work address of their own, the person has no colleagues Docket can recognize, so
  // only someone writing from an organization counts as outside.
  const outside = others.some((domain) =>
    colleagues.size > 0 ? !colleagues.has(domain) : !SHARED_MAIL_DOMAINS.has(domain),
  );
  return outside ? 'external_meeting' : 'meeting';
}

/**
 * Place an event in a category, or return null when it should get no tasks.
 *
 * @remarks
 * A label the person wrote wins, then the calendar the event is on, then what the title names.
 * The people invited come last because they can only tell one kind of meeting from another: a
 * fundraiser with outside guests is still a fundraiser.
 */
export function classifyEvent(facts: EventTaskFacts): EventTaskClassification | null {
  const label = labelled(facts);
  if (label === 'none') return null;
  if (label) return { category: label, rule: 'label' };
  if (facts.attendees.some(({ self, responseStatus }) => self && responseStatus === 'declined')) {
    return null;
  }
  const calendar = matchWords(facts.calendarTitle, CALENDAR_WORDS);
  if (calendar) return { category: calendar, rule: 'calendar' };
  const title = matchWords(facts.title, TITLE_WORDS);
  if (title) return { category: title, rule: 'title' };
  const people = byAttendees(facts);
  return people ? { category: people, rule: 'attendees' } : null;
}

/** The event name without the labels a person wrote for Docket. */
export function eventTaskSubject(title: string): string {
  const cleaned = title
    .replace(LABEL, (whole: string, word: string) => {
      const label = word.toLowerCase();
      return label === OPT_OUT_LABEL || label in LABELS ? '' : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || title.trim();
}

/** What Docket does when an event of one kind appears on the calendar. */
export const EventTaskMode = z.enum(['off', 'tasks', 'tasks_and_suggestions']).meta({
  id: 'EventTaskMode',
  description:
    'Whether an event of this kind gets no tasks, the tasks its template defines, or those tasks plus further ones Athena proposes for approval.',
});
/** What Docket does when an event of one kind appears on the calendar. */
export type EventTaskMode = z.infer<typeof EventTaskMode>;

/** One kind of event and what the person wants from it. */
export const EventTaskSettingOut = z
  .object({
    category: EventTaskCategory,
    mode: EventTaskMode,
    templateId: z
      .string()
      .nullable()
      .describe('The work template that defines the tasks. Null without a personal workspace.'),
  })
  .meta({ id: 'EventTaskSetting', description: 'One kind of event and the tasks it gets.' });
/** One kind of event and what the person wants from it. */
export type EventTaskSettingOut = z.infer<typeof EventTaskSettingOut>;

/** Every kind of event, in a fixed order. */
export const EventTaskSettingsOut = z
  .object({
    organizationId: z
      .string()
      .nullable()
      .describe('The personal workspace that holds the tasks and their templates.'),
    items: z.array(EventTaskSettingOut),
  })
  .meta({ id: 'EventTaskSettings', description: 'The tasks each kind of calendar event gets.' });
/** Every kind of event, in a fixed order. */
export type EventTaskSettingsOut = z.infer<typeof EventTaskSettingsOut>;

/** A change to one kind of event. */
export const EventTaskSettingPatch = z
  .object({ mode: EventTaskMode })
  .meta({ id: 'EventTaskSettingPatch', description: 'What events of this kind should get.' });
/** A change to one kind of event. */
export type EventTaskSettingPatch = z.infer<typeof EventTaskSettingPatch>;
