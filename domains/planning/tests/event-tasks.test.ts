import { describe, expect, it } from 'vitest';

import { classifyEvent, eventTaskSubject, type EventTaskFacts } from '../src/event-tasks';

const base: EventTaskFacts = {
  title: 'Untitled',
  description: null,
  calendarTitle: 'Work',
  allDay: false,
  attendees: [],
  ownEmails: ['nia@harborarts.org'],
};
const event = (facts: Partial<EventTaskFacts>): EventTaskFacts => ({ ...base, ...facts });
const guest = (email: string) => ({ email });

describe('classifyEvent', () => {
  it('lets a label the person wrote win over every other rule', () => {
    expect(
      classifyEvent(event({ title: 'Spring gala #deadline', calendarTitle: 'Travel' })),
    ).toEqual({ category: 'deadline', rule: 'label' });
    expect(
      classifyEvent(event({ title: 'Lunch', description: 'With donors #Fundraiser' })),
    ).toEqual({ category: 'social_event', rule: 'label' });
  });

  it('never makes tasks for an event labelled #notasks', () => {
    expect(classifyEvent(event({ title: 'Flight to Oakland #travel #notasks' }))).toBeNull();
  });

  it('uses the calendar an event is on before its title', () => {
    expect(classifyEvent(event({ title: 'Reception', calendarTitle: 'Travel plans' }))).toEqual({
      category: 'travel',
      rule: 'calendar',
    });
  });

  it.each([
    ['Harbor Arts spring gala', 'social_event'],
    ['Flight SFO to JFK', 'travel'],
    ['Grant application due', 'deadline'],
    ['Dentist', 'appointment'],
  ] as const)('reads %s as %s', (title, category) => {
    expect(classifyEvent(event({ title }))).toEqual({ category, rule: 'title' });
  });

  it('keeps a fundraiser with outside guests a fundraiser', () => {
    expect(
      classifyEvent(event({ title: 'Donor reception', attendees: [guest('kim@bank.example')] })),
    ).toEqual({ category: 'social_event', rule: 'title' });
  });

  it('separates meetings with colleagues from meetings with other people', () => {
    expect(
      classifyEvent(event({ title: 'Standup', attendees: [guest('omar@harborarts.org')] })),
    ).toEqual({ category: 'meeting', rule: 'attendees' });
    expect(
      classifyEvent(
        event({
          title: 'Catch up',
          attendees: [guest('omar@harborarts.org'), guest('kim@bank.example')],
        }),
      ),
    ).toEqual({ category: 'external_meeting', rule: 'attendees' });
  });

  it('does not treat a friend on a shared mail host as an outside organization', () => {
    const personal = { title: 'Dinner', ownEmails: ['nia@gmail.com'] };
    expect(
      classifyEvent(event({ ...personal, attendees: [guest('sam@icloud.com')] }))?.category,
    ).toBe('meeting');
    expect(
      classifyEvent(event({ ...personal, attendees: [guest('kim@bank.example')] }))?.category,
    ).toBe('external_meeting');
  });

  it('ignores rooms, the person themselves, and events with nobody else on them', () => {
    expect(
      classifyEvent(
        event({
          title: 'Focus',
          attendees: [
            guest('room-4@resource.calendar.google.com'),
            guest('Nia@harborarts.org'),
            { email: 'nia@other.example', self: true },
          ],
        }),
      ),
    ).toBeNull();
  });

  it('makes no tasks for an event the person declined', () => {
    expect(
      classifyEvent(
        event({
          title: 'Spring gala',
          attendees: [{ email: 'nia@harborarts.org', self: true, responseStatus: 'declined' }],
        }),
      ),
    ).toBeNull();
  });

  it.each([
    'Residue review',
    'Train the new hires',
    'Travel budget review',
    'Third-party audit',
    'Conference call',
    'Vet the contract',
    'Pay due diligence invoice',
    'Fundraising strategy',
  ])('leaves "%s" alone, because the words only look like an event', (title) => {
    expect(classifyEvent(event({ title }))).toBeNull();
  });
});

describe('eventTaskSubject', () => {
  it('drops the labels written for Docket and keeps other hashtags', () => {
    expect(eventTaskSubject('Spring gala #fundraiser')).toBe('Spring gala');
    expect(eventTaskSubject('Planning #q3')).toBe('Planning #q3');
    expect(eventTaskSubject('#travel')).toBe('#travel');
  });
});
