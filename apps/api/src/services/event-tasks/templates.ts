/**
 * `@docket/api` — the work templates behind the tasks Docket makes from calendar events.
 *
 * @remarks
 * Each kind of event starts with one template in the person's own workspace. It is an ordinary
 * template, so editing it changes the tasks later events get. `{event}` in a title stands for the
 * event's name.
 */
import { db, eventTaskSetting, template, type EventTaskMode } from '@docket/db';
import { EventTaskCategory } from '@docket/planning/event-tasks';
import { BlueprintStep } from '@docket/work/work-template-blueprint';
import { WorkTemplateCreate, WorkTemplateDefinition } from '@docket/work/work-template-contract';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';

import { seedDefaultTemplates } from '../../lib/templates/defaults';
import {
  createWorkTemplateInTransaction,
  reconcileTemplateCreationEffects,
} from '../../lib/templates/creation';
import { loadCreationActor } from '../../lib/work-creation/context';

/** Where one person's event tasks are made. */
export interface EventTaskOwner {
  readonly userId: string;
  readonly organizationId: string;
  readonly actorId: string;
}

/** What one category of event does for one person. */
export interface EventTaskSetting {
  readonly category: EventTaskCategory;
  readonly mode: EventTaskMode;
  /** The template that defines the tasks, or null until it is first needed. */
  readonly templateId: string | null;
}

/** One task around the event: its key, title, timing in days, and what it is for. */
type StepOutline = readonly [key: string, title: string, days: number, description: string];

/** The shipped template and starting mode of one category. */
interface CategoryDefault {
  readonly mode: EventTaskMode;
  readonly name: string;
  readonly title: string;
  readonly steps: readonly StepOutline[];
}

/** The usual step before an event. */
const PREPARE_STEP = 'prepare';
/** The step that happens once the event is over. */
export const FOLLOW_UP_STEP = 'follow_up';

const DEFAULTS: Readonly<Record<EventTaskCategory, CategoryDefault>> = {
  meeting: {
    // Most calendars hold more internal meetings than anything else, so these would bury the rest.
    mode: 'off',
    name: 'Meeting',
    title: '{event}',
    steps: [
      [PREPARE_STEP, 'Prepare for {event}', -1, 'Read what was shared and note what to raise.'],
      [FOLLOW_UP_STEP, 'Follow up on {event}', 1, 'Write down decisions and who does what next.'],
    ],
  },
  external_meeting: {
    mode: 'tasks',
    name: 'Meeting with people outside your organization',
    title: '{event}',
    steps: [
      [PREPARE_STEP, 'Prepare for {event}', -1, 'Look up who is coming and what you want from it.'],
      [FOLLOW_UP_STEP, 'Follow up on {event}', 1, 'Send a note with what was agreed.'],
    ],
  },
  social_event: {
    mode: 'tasks',
    name: 'Social or fundraising event',
    title: 'Attend {event}',
    steps: [
      [
        PREPARE_STEP,
        'Prepare for {event}',
        -1,
        'Check the time, place, dress and who will be there.',
      ],
      [FOLLOW_UP_STEP, 'Follow up on {event}', 1, 'Write to the people you met.'],
    ],
  },
  travel: {
    mode: 'tasks',
    name: 'Travel',
    title: '{event}',
    steps: [
      [
        'confirm',
        'Confirm bookings for {event}',
        -7,
        'Check tickets, lodging and how you get there.',
      ],
      ['pack', 'Pack for {event}', -1, 'Pack, check in, and save what you need offline.'],
    ],
  },
  deadline: {
    mode: 'tasks',
    name: 'Deadline',
    title: 'Finish {event}',
    steps: [['review', 'Check progress on {event}', -3, 'List what is left and who has it.']],
  },
  appointment: {
    mode: 'tasks',
    name: 'Appointment',
    title: '{event}',
    steps: [
      [PREPARE_STEP, 'Get ready for {event}', -1, 'Find documents and write down questions.'],
    ],
  },
};

/** The template definition a category starts with. */
function defaultDefinition(category: EventTaskCategory): WorkTemplateDefinition {
  const { name, title, steps } = DEFAULTS[category];
  return WorkTemplateDefinition.parse({
    name,
    description: 'Tasks Docket makes when this kind of event is on your calendar.',
    payload: { targetType: 'task', title, priority: 'none' },
    blueprint: {
      steps: steps.map(([key, stepTitle, days, description], sort) =>
        BlueprintStep.parse({
          key,
          kind: 'task',
          parentStepKey: null,
          sort,
          optional: { enabled: false, selectedByDefault: true },
          template: null,
          fields: { title: stepTitle, description },
          teamRule: 'parent_team',
          actorRule: 'parent_responsible',
          cycleRule: 'none',
          dates: {
            dueDate: {
              kind: 'anchor',
              anchor: { kind: 'parent' },
              offset: { days, unit: 'calendar' },
            },
          },
        }),
      ),
      dependencies: [],
    },
  });
}

/** Every category's setting, shipped defaults included. An archived template counts as none. */
export async function loadEventTaskSettings(userId: string): Promise<EventTaskSetting[]> {
  const rows = await db
    .select({
      category: eventTaskSetting.category,
      mode: eventTaskSetting.mode,
      templateId: template.id,
    })
    .from(eventTaskSetting)
    .leftJoin(
      template,
      and(eq(template.id, eventTaskSetting.templateId), ne(template.publicationState, 'archived')),
    )
    .where(eq(eventTaskSetting.userId, userId));
  const stored = new Map(rows.map((row) => [row.category, row]));
  return EventTaskCategory.options.map((category) => ({
    category,
    mode: stored.get(category)?.mode ?? DEFAULTS[category].mode,
    templateId: stored.get(category)?.templateId ?? null,
  }));
}

/** Create the templates a person does not have yet, once, and return every setting. */
export async function ensureEventTaskTemplates(
  owner: EventTaskOwner,
  categories: readonly EventTaskCategory[] = EventTaskCategory.options,
): Promise<EventTaskSetting[]> {
  const current = await loadEventTaskSettings(owner.userId);
  if (current.every((row) => row.templateId !== null || !categories.includes(row.category))) {
    return current;
  }
  // The shipped templates are only added to a workspace that has none, so they go in first.
  await seedDefaultTemplates(owner.organizationId, owner.actorId);
  const effects = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`event-tasks:${owner.userId}`}, 0))`,
    );
    const existing = await tx
      .select({ category: eventTaskSetting.category })
      .from(eventTaskSetting)
      .innerJoin(template, eq(template.id, eventTaskSetting.templateId))
      .where(
        and(
          eq(eventTaskSetting.userId, owner.userId),
          inArray(eventTaskSetting.category, [...categories]),
          ne(template.publicationState, 'archived'),
        ),
      );
    const have = new Set(existing.map((row) => row.category));
    const actor = await loadCreationActor(tx, owner.organizationId, owner.actorId);
    const created = [];
    for (const category of categories.filter((value) => !have.has(value))) {
      const result = await createWorkTemplateInTransaction(
        tx,
        actor,
        WorkTemplateCreate.parse({
          targetType: 'task',
          scope: 'organization',
          ownerActorId: owner.actorId,
          offeredTeamIds: [],
          definition: defaultDefinition(category),
        }),
        { publish: true, isSeed: true },
      );
      created.push(...result.effects);
      await tx
        .insert(eventTaskSetting)
        .values({ userId: owner.userId, category, templateId: result.row.id })
        .onConflictDoUpdate({
          target: [eventTaskSetting.userId, eventTaskSetting.category],
          set: { templateId: result.row.id, updatedAt: new Date() },
        });
    }
    return created;
  });
  await reconcileTemplateCreationEffects(effects);
  return loadEventTaskSettings(owner.userId);
}

/** Change what one category does. */
export async function setEventTaskMode(
  userId: string,
  category: EventTaskCategory,
  mode: EventTaskMode,
): Promise<void> {
  await db
    .insert(eventTaskSetting)
    .values({ userId, category, mode })
    .onConflictDoUpdate({
      target: [eventTaskSetting.userId, eventTaskSetting.category],
      set: { mode, updatedAt: new Date() },
    });
}
