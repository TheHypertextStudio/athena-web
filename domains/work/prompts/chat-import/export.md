---
id: export
version: 1
title: Export for Docket
description: Ask a chatbot to export its conversation as tasks, projects and notes Docket can import.
---

Read this entire conversation from the start, including any files or sources it used. I want to move its outcomes into my task manager, Docket, and I can't copy this chat out myself, so you write the export.

First, in two to five sentences, summarize what we decided and what is still open. Then put the work that is left into the block below as tasks, grouped into projects where it helps. Include only work someone agreed to do or that clearly follows from a decision. Do not invent work, owners or dates.

Put what someone who did not read this chat needs into the block's `context` field as a Markdown document: what we decided and why, what we found with sources and links, and what is still uncertain. If the conversation was research, this is where the findings go, and the follow-ups (things to verify, decide, try or build) become tasks.

End your answer with exactly one fenced code block tagged `docket-import` and nothing after it. The block holds JSON in this shape:

```json
{
  "format": "docket-import/1",
  "title": "A short name for this batch of work",
  "context": "A Markdown summary of what was decided and why",
  "items": [
    { "id": "p1", "kind": "project", "title": "Project name", "description": "Goal and scope" },
    { "id": "t1", "kind": "task", "title": "Do the first thing", "parent": "p1" },
    {
      "id": "t2",
      "kind": "task",
      "title": "Do the next thing",
      "parent": "p1",
      "dependsOn": ["t1"]
    }
  ]
}
```

Rules for the block:

- `id` is a short handle you choose, unique in the block, made of letters, digits, `.`, `_` or `-`.
- `kind` is `task` or `project`. Use a project only for a group of three or more related tasks.
- `title` is short and starts with a verb for tasks.
- `description` is optional Markdown: the detail, decisions and links a person needs to do the work.
- `parent` is optional and only on a task: the `id` of a project in this block.
- `dependsOn` is optional: `id`s of items of the same kind that must finish first. No cycles.
- `due` is optional, `YYYY-MM-DD`. Include it only when the conversation stated that date. Never invent or estimate a date.
- `estimateMinutes` is optional. Include it only when the conversation stated how long something takes.
- `labels` is optional: short label names such as `bug` or `writing`.
- Leave out any item that is already done, and anything nobody agreed to do.
- The JSON must be valid: double quotes, no comments, no trailing commas.
