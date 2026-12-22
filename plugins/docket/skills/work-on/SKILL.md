---
name: work-on
description: Use when starting, resuming, diagnosing, planning, or coordinating substantive work with Docket enabled, even when the latest request omits Docket, or when assigned a Docket task, project, initiative, or program. Respect explicit requests to work outside Docket.
---

# Work from Docket

Start substantive assignments by resolving an existing Docket task or project. This includes diagnosing
a concrete problem and planning its fix, even when no edits were requested. Reuse the known work
reference or search available Docket tools before proceeding with that assignment. If tools are
deferred, use the host's tool discovery. Honor explicit opt-outs. Ordinary factual explanations need
no records; unavailable access or an unmatched record does not block independently scoped work.

Read [Agent assignments](../../references/agent-work.md) for matching, assignment levels, reporting
rights, and missing-record/access cases. Read [Working in Docket](../../references/work-management.md)
before work tools. Read [Subagents](../../references/subagents.md) only when coordinating workers.

1. Read the matching Docket record, or establish and disclose the tracking gap. Identify the
   responsibility actually assigned: task execution, project
   coordination, initiative assessment/stewardship, or program operation. Explain the chosen record,
   intended result, verification, and reporting behavior when establishing or changing the assignment.
2. Read its scope and relevant dependencies. Execute the next action within that responsibility and
   current authority. Use `plan-work` for shaping work, `capture-work` for authorized missing tasks,
   and `get-back-on-track` when activity drifts from the assignment.
3. Verify the requested deliverable at its assigned level. Record authorized results on the original
   records through `update-work`; otherwise report them in conversation with the work reference and
   the explicit tracking gap. Reconcile current state before writing.

When no assignment was named and you are working unattended, take work from the queue: call
`next_work` to claim the best ready task (delegated to you, labeled `agent-ready`, or unassigned where
the workspace allows it), call it again within 30 minutes to keep the claim on long work, and close it
with `submit_work`: `done` with a summary of what changed, `needs_review` when a person must check it,
or `blocked`. When another task has to finish first, name it in `blockerTaskId`. Otherwise write
`blockerReason` as one question a person can answer without opening the task. If the work you claim
has an `answeredBlocker`, start from that answer. If it has `requestedChanges`, keep the earlier work and
make those changes. Call `next_work` again for the next task until it
returns no work.

Parent context informs decisions; it does not enlarge authority. Do not invent hierarchy, persist
chat associations the host has not saved, or claim a project succeeded merely because its tasks did.
Keep detailed execution evidence in linked artifacts and descriptions useful for the next execution.
