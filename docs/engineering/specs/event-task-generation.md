# Tasks from calendar events

When an event of a kind Docket knows appears on a person's calendar, Docket makes the tasks that
kind of event usually needs. Fixed rules decide the kind and a work template decides the tasks.
Athena may propose further tasks, and those wait for the person.

## Kinds of event

| Category           | Starts as | Tasks the first template makes                                |
| ------------------ | --------- | ------------------------------------------------------------- |
| `meeting`          | Off       | The meeting, Prepare (day before), Follow up (day after)      |
| `external_meeting` | Tasks     | The meeting, Prepare (day before), Follow up (day after)      |
| `social_event`     | Tasks     | Attend, Prepare (day before), Follow up (day after)           |
| `travel`           | Tasks     | The trip, Confirm bookings (7 days before), Pack (day before) |
| `deadline`         | Tasks     | Finish, Check progress (3 days before)                        |
| `appointment`      | Tasks     | The appointment, Get ready (day before)                       |

Internal meetings start off because most calendars hold more of them than of everything else.

## Which kind an event is

`classifyEvent` in `@docket/planning/event-tasks` reads the event and nothing else. The first rule
that matches wins:

1. **Label.** A word such as `#travel` or `#fundraiser` in the title or description. `#notasks`
   keeps the event from getting tasks.
2. **Declined.** An event the person declined gets no tasks.
3. **Calendar.** The name of the calendar the event is on, such as "Travel".
4. **Title.** Words that name the event, such as "gala", "flight to" or "dentist".
5. **People.** Someone invited from another organization makes it an external meeting. Only
   colleagues makes it an internal one. A shared mail host such as gmail.com is not an organization.

Title rules run before people because the people invited only tell one kind of meeting from another.
A fundraiser with outside guests is still a fundraiser. An event that matches nothing gets no tasks.

No model takes part in these rules or in the tasks a template makes.

## Making, moving and archiving tasks

`reconcileEventTasks` runs after every calendar sync: the scheduled sweep, a provider webhook, and
`POST /v1/me/calendar/sync`. It compares the calendar with `event_task_generation`, which holds one
row per person and event occurrence, so a repeated sync changes nothing. The occurrence is
identified by the provider's event identity, so an event on two calendars gets one set of tasks. A
failure is reported in the sync result and does not undo the calendar sync.

- **New event.** An event that starts within 14 days and is on a calendar the person shows gets its
  template's tasks once. They go in the person's own workspace, assigned to them and linked to the
  event. An event further away gets them when it comes within 14 days. Someone without a personal
  workspace gets none, because titles in a shared workspace would show teammates what is on a
  private calendar.
- **Event moved to another day.** The event's own task gets the new date and the tasks around it
  follow through the template's relative dates. A date the person set stays. If they changed the
  date of the event's own task, nothing moves.
- **Event cancelled, deleted, or its calendar removed.** Tasks nobody has touched are archived. A
  task counts as touched when it was started, edited, given its own date, commented on, timed, or
  given a subtask. The event's own task stays while any task under it does.
- **Event restored.** The tasks archived with it come back.

Tasks for an event that has already happened are left as they are.

## Changing the tasks

Each category has one ordinary work template in the person's workspace, created the first time the
settings are read or an event needs it. Editing and publishing it changes the tasks later events
get. `{event}` in a title stands for the event's name without its labels. When a template is
archived, the next read makes a new one from the shipped tasks.

Settings, Calendar, "Tasks from events" lists the categories. The routes are
`GET /v1/me/calendar/event-tasks` and `PATCH /v1/me/calendar/event-tasks/:category`, with a `mode`
of `off`, `tasks` or `tasks_and_suggestions`. A change applies to events that have no tasks yet.

## Athena's suggestions

With `tasks_and_suggestions`, Docket starts one Athena session per event after its tasks exist. The
session may use Docket's own reads and `organize`, and `organize` only for tasks in that workspace.
Its plan is always a proposal in Needs you, even for someone who lets Athena do routine work
without asking, because nobody asked for these tasks and the event may have been written by someone
else. The event's text reaches Athena marked as someone else's words. Any other call ends the
session with nothing recorded.

An approved plan puts each suggestion under the event's own task, which it finds by title. If the
person renamed that task before approving, the plan makes a new task with the old name instead.

A session that cannot start is marked failed and is not retried. The template's tasks are
unaffected.
