# Navigation preferences

A person arranges their sidebar once and every client follows it. The arrangement is the
`navigation` group of Hub preferences (`GET`/`PATCH /v1/hub/preferences`), next to the per-view
state (`viewState`) that already travels with the person.

## Shape

```json
{ "navigation": { "hidden": ["workspace:graph"], "order": ["workspace:projects"] } }
```

- `hidden` lists destination ids the person removed. `home:today`, `home:search` and
  `workspace:settings` ignore it: Settings is where the arrangement is undone, so it stays
  reachable.
- `order` lists destination ids in the person's order. Listed ids lead their bucket (Home or
  Workspace); unlisted ids keep the product order after them.
- Ids are `home:<key>` or `workspace:<key>`. The shell owns the list
  (`NAVIGATION_DESTINATION_IDS` in `@docket/ui`). Clients ignore ids they do not know, so
  destinations can be added or retired without migrating stored preferences.
- `PATCH` merges the group's two fields independently, so hiding never erases an order.

## Readers

- Web: `resolveNavigationCatalog` applies it to the expanded sidebar, the rail and the More
  menu. Settings › Profile › Sidebar writes it (switch to show or hide, grip to reorder, keyboard
  included).
- Android: the Work screen reads the same group and shows the workspace destinations it supports
  (My Work, Triage, Cycles, Programs, Projects, Initiatives) in this order, minus hidden ones.

Per-view arrangement (grouping, sort, layout, favorite saved views) stays in `viewState`; a list
on any client that mirrors a web view reads its instance there.

## Task page properties

The `taskProperties` group decides which properties a Task page shows beside its body, with the
same `{ hidden, order }` shape and merge rule as `navigation`:

```json
{ "taskProperties": { "hidden": ["estimate", "program"], "order": ["labels"] } }
```

- Keys: `priority`, `assignee`, `delegate`, `project`, `parent`, `milestone`, `cycle`,
  `program`, `labels`, `due`, `start`, `estimate`. Status is not listed; it always shows.
- Clients ignore keys they do not know and keep them when they write, so a property one client
  adds never erases another client's choice.
- A kept property with no value shows only where the client can set it, so a page never lists
  rows that read "None" and do nothing.
- Android chooses them in a bottom sheet on phones and a dialog from 600dp. A choice made offline
  is saved on the device and sent with the next read. Web reads the group as a follow-up.

The Task aggregate (`GET /v1/orgs/:orgId/tasks/:taskId/aggregate-detail`) names every entity
these properties refer to in `references.named` (`{ kind, id, name }`), so a client shows owner,
delegate, project, program, milestone, cycle and parent names from one read.

## Today cards

The `today` group holds the cards a person added to Today, in the order they show:

```json
{ "today": { "cards": ["open-time", "project:<organizationId>:<projectId>"] } }
```

- `open-time` shows the next free time and what fits it. `project:…` shows what is next in one project.
- The current task and Today's plan are not listed; they always show.
- `cards` replaces the stored list, so removing a card sends the list without it.
- Clients skip cards they do not know and keep them when they write.
- Android adds and removes cards. A choice made offline is saved on the device and sent with the next
  read. Web reads the group as a follow-up.
