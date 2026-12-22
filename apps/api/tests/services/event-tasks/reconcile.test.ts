/** Calendar sync makes an event's tasks once, moves them with it, and puts them away with it. */
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type * as Templates from '../../../src/services/event-tasks/templates';
import { dueTasks, providerEvent, seedOwner, taskNamed } from '../../support/event-task-fixtures';
import { getDb } from '../../support/routes-harness';

let schema: typeof DbModule;
let templates: typeof Templates;

beforeAll(async () => {
  schema = await getDb();
  templates = await import('../../../src/services/event-tasks/templates');
});

const FUNDRAISER_TASKS = [
  'Prepare for Spring Fundraiser: 2035-01-17',
  'Attend Spring Fundraiser: 2035-01-18',
  'Follow up on Spring Fundraiser: 2035-01-19',
];

describe('event tasks', () => {
  it('makes a fundraiser’s three tasks once, linked to the event and assigned to its owner', async () => {
    const owner = await seedOwner('EventMaker');
    expect(await owner.sync([providerEvent()])).toMatchObject({ generated: 1 });
    expect(await owner.sync([providerEvent()])).toMatchObject({ generated: 0, moved: 0 });
    expect(await dueTasks(owner)).toEqual(FUNDRAISER_TASKS);

    const root = await taskNamed(owner, 'Attend Spring Fundraiser');
    const prepare = await taskNamed(owner, 'Prepare for Spring Fundraiser');
    expect(root.assigneeId).toBe(owner.actorId);
    expect(prepare).toMatchObject({ parentTaskId: root.id, assigneeId: owner.actorId });
    const links = await schema.db
      .select({
        role: schema.calendarItemTaskLink.role,
        title: schema.calendarItemTaskLink.itemTitleSnapshot,
      })
      .from(schema.calendarItemTaskLink)
      .where(eq(schema.calendarItemTaskLink.organizationId, owner.orgId));
    expect(links.map((link) => link.role).sort()).toEqual(['follow_up', 'prep', 'related']);
    expect(new Set(links.map((link) => link.title))).toEqual(new Set(['Spring Fundraiser']));
  });

  it('leaves alone events that match nothing, are too far away, or opted out', async () => {
    const owner = await seedOwner('EventSkipper');
    const quiet = [
      providerEvent({ title: 'Lunch' }),
      providerEvent({ startsAt: new Date('2035-03-01T18:00:00Z'), endsAt: null }),
      providerEvent({ description: 'My sister is hosting. #notasks' }),
    ].map((event, index) => ({
      ...event,
      externalEventId: `quiet-${String(index)}`,
      eventIdentity: { namespace: 'fake-event:primary', value: `quiet-${String(index)}` },
    }));
    expect(await owner.sync(quiet)).toMatchObject({ generated: 0 });
    expect(await dueTasks(owner)).toEqual([]);
  });

  it('never puts a private calendar into a shared workspace', async () => {
    const owner = await seedOwner('EventTeammate', false);
    expect(await owner.sync([providerEvent()])).toMatchObject({ generated: 0 });
    expect(await dueTasks(owner)).toEqual([]);
  });

  it('makes nothing for a kind that is turned off', async () => {
    const owner = await seedOwner('EventOff');
    await templates.setEventTaskMode(owner.userId, 'social_event', 'off');
    expect(await owner.sync([providerEvent()])).toMatchObject({ generated: 0 });
  });

  it('moves the tasks when the event moves, except a date the person set', async () => {
    const owner = await seedOwner('EventMover');
    await owner.sync([providerEvent()]);
    const followUp = await taskNamed(owner, 'Follow up on Spring Fundraiser');
    await schema.db
      .update(schema.task)
      .set({
        dueDate: new Date('2035-01-30T00:00:00Z'),
        blueprintDateBindings: Object.fromEntries(
          Object.entries(followUp.blueprintDateBindings).map(([field, binding]) => [
            field,
            { ...binding, manual: true },
          ]),
        ),
      })
      .where(eq(schema.task.id, followUp.id));

    const moved = providerEvent({
      startsAt: new Date('2035-01-21T02:00:00Z'),
      endsAt: new Date('2035-01-21T05:00:00Z'),
    });
    expect(await owner.sync([moved])).toMatchObject({ moved: 1, generated: 0 });
    expect(await dueTasks(owner)).toEqual([
      'Prepare for Spring Fundraiser: 2035-01-19',
      'Attend Spring Fundraiser: 2035-01-20',
      'Follow up on Spring Fundraiser: 2035-01-30',
    ]);
  });

  it('archives untouched tasks when the event is deleted, and restores them if it returns', async () => {
    const owner = await seedOwner('EventCanceller');
    await owner.sync([providerEvent()]);
    const deleted = providerEvent({ cancelled: true, status: 'cancelled' });
    expect(await owner.sync([deleted])).toMatchObject({ retired: 1 });
    expect(await dueTasks(owner)).toEqual([]);
    expect(await owner.sync([deleted])).toMatchObject({ retired: 0 });
    expect(await owner.sync([providerEvent()])).toMatchObject({ restored: 1, generated: 0 });
    expect(await dueTasks(owner)).toEqual(FUNDRAISER_TASKS);
  });

  it('keeps a task someone commented on, and the event task above it', async () => {
    const owner = await seedOwner('EventKeeper');
    await owner.sync([providerEvent()]);
    const prepare = await taskNamed(owner, 'Prepare for Spring Fundraiser');
    await schema.db.insert(schema.comment).values({
      organizationId: owner.orgId,
      authorId: owner.actorId,
      subjectType: 'task',
      subjectId: prepare.id,
      body: 'Bought the ticket already.',
    });
    await owner.sync([providerEvent({ cancelled: true, status: 'cancelled' })]);
    expect(await dueTasks(owner)).toEqual(FUNDRAISER_TASKS.slice(0, 2));
  });

  it('sets up one published template for each kind of event, once', async () => {
    const owner = await seedOwner('EventEditor');
    const settings = await templates.ensureEventTaskTemplates({
      userId: owner.userId,
      organizationId: owner.orgId,
      actorId: owner.actorId,
    });
    const templateIds = settings.flatMap((row) => (row.templateId ? [row.templateId] : []));
    expect(templateIds).toHaveLength(settings.length);
    const again = await templates.ensureEventTaskTemplates({
      userId: owner.userId,
      organizationId: owner.orgId,
      actorId: owner.actorId,
    });
    expect(again).toEqual(settings);
    const rows = await schema.db
      .select({ state: schema.template.publicationState })
      .from(schema.template)
      .where(inArray(schema.template.id, templateIds));
    expect(new Set(rows.map((row) => row.state))).toEqual(new Set(['published']));
  });
});
