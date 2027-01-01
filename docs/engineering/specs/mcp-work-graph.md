# The work graph in assistants

A person asks an assistant for work in their own words, such as "Show me the remaining work for
launching Curfew". The assistant calls `view_work_graph` once. It reads a short answer, and the person
sees a graph they can explore. Nothing here changes saved work.

- Tool: `apps/api/src/mcp/work-graph-tool.ts`
- Request and answer: `apps/api/src/work-graph/contract.ts`
- Card: `packages/work-graph/src/card/`, served as `ui://docket/work-graph`
- What the graph means and how it is laid out: [work-graph.md](work-graph.md)

## Asking

Every field is optional.

| Field            | Meaning                                                                      |
| ---------------- | ---------------------------------------------------------------------------- |
| `about`          | The person's words. Matched to the names of work                             |
| `scope`          | The same as `about`, when the kind and ID are known                          |
| `orgId`          | One workspace. Without it, every workspace the caller belongs to is searched |
| `show`           | `remaining` (default), or `all` to add completed and canceled work           |
| `groupBy`        | The field to divide by, or `none`                                            |
| `filters`        | A field, names or IDs, and `not`. `me` and `none` work as names              |
| `search`         | Words in a Task's title                                                      |
| `focus`, `level` | What to open on, and how far to zoom in                                      |

`nameMatch` in `domains/work` compares words by their stems, so "launching" finds "Launch". When
several names fit equally well, the larger thing wins, open work wins over closed work, and the others
are listed in `otherMatches` so the assistant can offer them.

A name that matches nothing is an error that says what was looked for. A filter value that matches
nothing is an error that lists the values there are. An assistant can correct itself from either.

A person in several workspaces who names nothing is asked which workspace they mean.

## Answering

The result has two parts.

- `structuredContent` is for the model: counts, up to ten Tasks that nothing blocks, up to ten blocked
  Tasks with what blocks them, and the Projects in the order they can be worked through. The counts
  always cover everything. The text part says the same for clients that read only text.
- `_meta['docket/workGraph']` is for the card: the graph itself. MCP Apps clients pass it to the card
  and keep it away from the model, so a large graph costs no tokens.

Work from outside the scope is drawn when it blocks work inside, and is never counted.

The card gets every Task when there are at most 600, so filters and grouping need no further call.
Above that it gets the Tasks that the filters left. If those are still too many it gets Projects
only, and opening one asks for its Tasks. `holds` says which of the three was sent.

## Who sees what

The tool needs `work:read`. Access is checked again on every call, before anything is counted or
written. Work the caller may not see is left out with its dependencies, and nothing says that it
exists. An arrow that is missing is therefore no proof that a Task can start, and the text part says
that only dependencies recorded in Docket are known.

## The card

A card at least 600 pixels wide shows the map. A narrower one shows the list, with lines beside the
rows. Gemini does not allow menus, floating panels, scrolling inside a card, or text under 13 points,
so filters and grouping open as a panel in the page, and details sit beside or below the graph.

- In a conversation, a plain wheel scrolls the conversation. Pinching, or Control with the wheel, zooms.
- Search, filters and grouping need full screen, or a client that has none.
- The card tells the assistant what is on screen and what is selected, so a person can say "assign
  this to me" next. That never starts a turn.
- The card has no buttons that change work. The assistant does that with its other tools.

Clients may drop `_meta`. The card then shows the short answer with a link to Docket, and asks for the
graph once itself.

Task, Project, Program and Initiative cards, and lists of one Project's Tasks, open the same graph in
place and offer a way back.

## Changing it

An assistant shows a card as one HTML document with no network, so the graph's code is bundled into it.
The bundle is committed at `apps/api/src/mcp/apps/work-graph-card.generated.ts`. After a change in
`packages/work-graph`, write it again:

```sh
pnpm --filter @docket/api work-graph:generate
```

A test fails when the bundle no longer matches its source.

To see the card, run this with a folder for the pictures. It opens the real card in a stand-in for an
assistant, at several sizes, and fails when something is cut off at the side or smaller than 13 pixels.

```sh
CAPTURE_DIR=/tmp/cards pnpm --filter @docket/api work-graph:verify
```

The pictures show made-up work. `GRAPH_FILE` takes a saved response of `GET /v1/orgs/:orgId/work-graph`
instead, and `GRAPH_ABOUT` what to ask for in it. Never commit either.

A real assistant is a separate check. The stand-in proves nothing about what a client allows.
