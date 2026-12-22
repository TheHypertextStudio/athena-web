# Session context: hand something to an agent while it works

> **Area:** `athena` · **Routes:** `apps/api/src/routes/session-context-routes.ts` · **Rules:**
> `apps/api/src/services/session-context/` · **Client:** Today, Working

A person often learns something halfway through a piece of agent work: a note, a link, a file. A
Task resource is the wrong home for it, because most of it is useless once the work is done. Session
context belongs to the work instead of the Task, and is deleted when the work ends. Anything worth
keeping is saved to the Task on purpose.

## What it can be attached to

| `kind`    | Work                                             | Who reads it                    | Who adds to it                                      |
| --------- | ------------------------------------------------ | ------------------------------- | --------------------------------------------------- |
| `session` | A session Athena runs                            | The person she works for        | The same person                                     |
| `session` | A registered agent's session                     | Anyone who can see the Task     | `contribute` on the Task, and the agent             |
| `claim`   | A Task taken from the work queue (`next_work`)   | Anyone who can see the Task     | `contribute` on the Task, and the agent holding it  |

Work the caller cannot see is `404`. The ongoing Athena conversation is also `404`: it never ends, so
context on it would never be deleted.

One piece of work holds 20 items. A note holds 50,000 characters and a file 4 MB.

## How the agent gets it

- **Sessions Docket runs** read it into the system prompt before every turn, so a note added during
  one turn reaches the next. A prompt carries 24,000 characters of context. Text files are included;
  other files are named only.
- **Work sent to a Lattice machine** carries it in the instructions, once. Context added after the
  machine takes the work would never be read, so Today stops offering **Add context** then.
- **Outside agents** get it in `next_work` as `work.context`, both when they claim a Task and when
  they renew the claim. They read a file at `docket://session-context/{itemId}` and add their own with
  `attach_session_context`. An agent that never calls `next_work` again does not see later additions.

Prompts label the block as reference data. A pasted page is something to read, not an instruction.

## When it is deleted

Ended work reads as empty at once. The sweep in `POST /internal/cron/elicitation-deadlines` deletes
the rows and files within five minutes. Work has ended when its session is `completed`, `failed` or
`canceled`, when its claim is released, or when the claim has been idle for 30 minutes. Deleting a
session or claim leaves its items without an owner, and the sweep deletes those too.

## Saving to the Task

`PUT /v1/me/session-context/:itemId/attachment` makes a normal Task resource: a link stays a link, a
file is copied, and a note becomes a Markdown file. The item also stays in the context until the work
ends, because the agent may still be reading it. Removing the item later leaves the resource alone.
