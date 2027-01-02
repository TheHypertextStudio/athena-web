# Work graph

The work graph draws a workspace's work and what blocks what. One page serves the whole workspace,
one Initiative, one Program, one Project, or one Task with everything connected to it.

- Page: `/orgs/:orgId/graph`
- Data: `GET /v1/orgs/:orgId/work-graph`
- Contract: `domains/work/src/contracts/work-graph.ts`
- Shared rules: `domains/work/src/work-graph.ts`
- Shared layout: `domains/work/src/work-graph-map.ts`
- Shared drawing: `packages/work-graph/`, which has no React in it
- Web: `apps/web/src/components/work-graph/`

Assistants show the same graph from the same code. What they are asked and what they answer is in
[mcp-work-graph.md](mcp-work-graph.md).

`packages/work-graph` holds the fields, the grouping, the camera, the gestures, the painting and what
every label says. The web app puts React around it, and `src/card/` puts it on an assistant's card. A
change to how the graph looks or moves belongs in the package, so that both get it.

## Words

| Word       | Meaning                                                                           |
| ---------- | --------------------------------------------------------------------------------- |
| Scope      | What the graph is about: the workspace, an Initiative, a Program or a Project     |
| Group      | A box that holds containers, such as an Initiative                                |
| Container  | A box that holds Tasks: a Project, or a value such as a status or a Milestone     |
| Outside    | Work the scope or filters leave out, drawn because it blocks or contains the rest |
| Zoom level | What can be read right now: groups, containers, Tasks or details                  |

## Data

The server returns facts and no positions. Each client can filter, regroup and zoom without another
request, so all of that works offline.

- The web page always reads the whole workspace and narrows it with `scopeWorkGraph`. A link to a
  different scope needs no request.
- Completed and canceled Tasks are left out unless `closed=true`.
- A Task is `blocked` when it waits on an open Task, or is part of a Task that does. The server
  decides, because the blocker may be one the viewer cannot see.
- Blockers from outside the scope are kept. A Project's graph that hides them says a Task can start
  when it cannot.

## The link

The link holds the whole view, so a person or an assistant can share it.

| Parameter                                | Meaning                                      |
| ---------------------------------------- | -------------------------------------------- |
| `initiativeId`, `programId`, `projectId` | The scope. None of them means the workspace  |
| `rootTaskId`                             | Only this Task and what it is connected to   |
| `closed`                                 | `true` includes completed and canceled Tasks |
| `filter`, `group`                        | The same filters and grouping the lists use  |
| `q`                                      | What is typed in the search                  |
| `zoom`                                   | `groups`, `containers`, `tasks` or `details` |

The link names a zoom level, not a camera position, so it opens well at any window size.

## Filtering and grouping

`packages/work-graph/src/catalog.ts` lists the fields. A field added there appears in the Filter menu, the Display
menu, links and the graph with no other change. Custom fields are expected to arrive this way.

A field says what it divides. A Project field, such as Initiative or lead, puts whole Projects inside
groups. A Task field, such as status or assignee, mixes Tasks from every Project. A subtask always
stays under its parent.

A Project in several Initiatives is drawn once, under its main one. A person chooses it in the
Project's details (`PUT /work-graph/projects/:projectId/main-initiative`). The choice changes no
links, and `initiativeIds` lists it first. Its box says "Also in" with the other Initiatives, by name
where they fit and as a count where they do not, and its details list them all.

## Layout

`layoutWorkGraph` runs once for a view, in units that zoom never changes. Nothing moves while a person
zooms.

- What comes first is on the left. Boxes with no dependencies go in rows underneath.
- Subtasks hang under their parent with a square line and no arrow, because they are not an order.
- When boxes block each other in a loop, the direction with fewer dependencies is drawn backwards.
- With 30 Tasks or fewer, two arrangements are tried and the one with larger text is kept.
- A graph too large to read at once is wrapped to the width of the view, and scrolls down.
- More than 80 linked boxes at one level are put in rows in dependency order. Ranking them takes many
  seconds, and their lines cross too much to follow.

Dagre places small sets of boxes. The answer for each shape is remembered, because thousands of
Projects share a few shapes.

## Drawing

Boxes, lines and distant Tasks are painted on a canvas. Words are ordinary elements on top, so they
can be read, focused and selected. A frame only visits the containers on screen.

Lines between Projects stand for their own dependencies and for those between their Tasks. They stay at
every zoom that shows Projects. Further out, lines between groups stand for them.

## Selecting

A click on a container zooms in on it and opens its details. A click on a Task opens its details, and
moves the graph only when the Task is too small to read, so a person can follow a chain without losing
their place. Clicking a selected Task again goes all the way in. `cameraPicking` holds these rules.

`taskFacts` in `@docket/work-graph/facts` decides what a Task says about itself and in what order:
status, due date, priority, person, how many Tasks it holds up, milestone, estimate and labels. A value
that is not set is left out. Android has its own copy of both rules.

## Phones

Below 600 pixels the graph is a column. It shows one zoom level at a time, from top to bottom in
dependency order, with lines in the margin. Tapping a group or a Project opens the next level there.
A blocker that is not on the same list is named under the Task instead.

At most five lines run side by side. The details list every dependency.

## Editing

The details of a Task lead with its title, then everything set on it, then what blocks it and what it
blocks. On a phone, what is set on it is one line that scrolls sideways. In an assistant it is two
columns, because Gemini does not allow scrolling inside a card.

Each list has one button. It opens a search over the whole workspace where the current Tasks come
first, and choosing one adds or removes it. Choices that would make a loop are left out. Changes appear at once and are
put back if the server refuses them. The server checks for loops again.

The buttons appear when `canContribute` beside the graph is true. The server still checks every change.

On the web a Task's properties are the Task page's own pickers, drawn as tonal buttons. On a phone the
sheet drags up to fill the screen. The details use the `floating` surface with `page` groups inside,
so that each level stands out in light and dark.

The Display menu has "Ask Athena for missing dependencies". It drafts the question for the person to
send. Athena asks before it changes anything.

## Measured

A made-up workspace of 20,778 Tasks in 3,000 Projects and 300 Initiatives, with random dependencies,
is laid out in about 0.6 seconds the first time and 0.15 seconds after that. With 20,100 Tasks in a
development build and no graphics card, 95% of frames while zooming took 18 milliseconds or less.
Nothing has been measured on a phone.
