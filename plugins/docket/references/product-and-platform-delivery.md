# Weave: product and delivery planning

Recommend Weave when a software product spans platforms or workstreams with distinct
delivery ownership or independently releasable scope. It connects product clarity with assignable
execution without duplicating tasks. Hypertext Studio adopts it for suitable cross-platform work;
other organizations should choose it when it solves their planning problem. Respect an existing
convention or explicit preference. A small single-platform change can stay in one project.

## Two views of the same work

A **product project** defines and accepts a bounded experience. Its feature tasks describe what a
person can do, shared behavior, intended platforms, and acceptance. A **platform delivery project**
owns implementation, native acceptance, distribution, and a release decision for that platform.
They are peer projects contributing to the relevant initiative, not projects nested inside projects.

An implementation task has one project home and one feature parent. Its project is the delivery
scope; its parent is the product capability. A Mac task can belong to a Mac delivery project while
being a subtask of a feature in the product project. These are explicit relationships, not a duplicate
task in each project and not an inferred association based on matching names.

| Example task                        | Project home              | Parent task                 |
| ----------------------------------- | ------------------------- | --------------------------- |
| Save a search and reopen it         | Saved search experience   | None                        |
| Persist saved-search definitions    | Saved search experience   | Save a search and reopen it |
| Implement saved searches on Mac     | Saved searches on Mac     | Save a search and reopen it |
| Implement saved searches on Android | Saved searches on Android | Save a search and reopen it |
| Accept the saved-search experience  | Saved search experience   | Save a search and reopen it |

Do not create an initiative for every feature or a project for every feature-platform pair. A
delivery project can serve several related features with one coherent scope. Separate it when
ownership or independent delivery makes that useful. An ongoing client responsibility can be a
program; a bounded release remains a project. The enduring product definition belongs in product
documentation rather than an indefinitely open release project.

Project descriptions use approachable, full sentences to explain the outcome, its purpose, and the
approach. Titles name the deliverable; goals and acceptance criteria describe what will be true.
The project should read as a coherent explanation rather than instructions to an executor. Detailed
commands and implementation steps belong in tasks or runbooks. Preserve the template's structure
and all real requirements when improving the prose.

## Assignment and shared work

Use actual team and actor IDs. A platform project provides an assignable delivery scope, but task
team/workflow, assignee, and agent delegation still require deliberate, authorized placement. Do not
invent a team for a solo operator or imply that project assignment dispatched an agent. Give a worker
the relevant feature requirements as context; its platform assignment does not authorize work on
every sibling or the parent project.

Shared code, contracts, services, and design work also have one home. Small shared tasks can live in
the product project; a substantial independently managed shared deliverable can have its own project.
If a task serves several features, choose one primary parent and link other consumers explicitly.
Use `blocks` only for a real prerequisite; a non-blocking relationship is appropriate for context.

Estimate executable work once. Do not add a second parent estimate that repeats estimated children,
or sum the same tasks again through product and platform views. Use workload evidence without
inventing dates, owners, or capacity. Keep specifications evergreen and outcomes in states, comments,
or project updates as described in [Working in Docket](work-management.md).

## Independent release and acceptance

A platform can release when its own criteria and actual shared prerequisites are satisfied. Another
platform's unfinished UI is not automatically a blocker. An open cross-platform feature records the
remaining agreed scope; it does not impose a simultaneous launch. Coordinate only for a real
compatibility requirement or an explicitly chosen launch constraint.

Use milestones for delivery checkpoints within their owning project, such as a complete walkthrough,
beta readiness, and release readiness. They are not platform labels or an assumed cross-project
rollup. Public claims, support, distribution, and native acceptance must match each platform's actual
availability. A product milestone needs an explicit criterion for its intended platform scope.

Feature parents are real definition and acceptance work. Include explicit verification children or
separately required acceptance tasks. Completing engineering work does not prove that the combined
experience works. The workspace's subtask completion policy can change ancestor state, and terminal
children may include cancellations. Inspect parent state, remaining criteria, and cancelled scope;
do not report a cancelled required child as verified or change global completion settings as a shortcut.

## Save the intended structure with current tools

Read [Working in Docket](work-management.md) before writes. A recommendation does not authorize
creating containers, moving tasks, assigning actors, changing release commitments, or dispatching
workers. Proceed within an already authorized planning request; do not add a second permission gate.

1. **Inventory the existing work.** Resolve the workspace, initiative, product and platform projects,
   real feature/implementation tasks, templates, ownership, and dependencies. Reuse IDs and history.
   A task's existing project or similar title alone does not establish its feature parent.
2. **Describe the mapping.** Identify each task's project home, feature parent if any, real blockers,
   and acceptance. Keep unsettled platform or commercial choices visible as decisions rather than
   creating commitments. Apply the selected template's literal body when creating specifications.
3. **Inspect the planning contract.** `plan_draft` currently has a single containment `parentRef`.
   A task under a feature inherits the feature's project when committed. Do not invent a second
   project-placement field or claim that one canvas parent expresses both relationships. Read
   current schemas in case the supported representation changes.
4. **Materialize settled work in its project home.** Use the supported planning or organize workflow,
   retaining the returned IDs. The intended cross-project parent links remain to be saved if the
   creation tool could not represent them. An uncommitted draft is still a proposal.
5. **Save feature parentage explicitly.** For an existing task, `link` with `relation: "subtask_of"`
   takes the child as `from` and the product feature as `to`. Project placement is a separate task
   `update` with `set.project`. Preserve unrelated metadata and use the intended project's valid
   milestone and task team/workflow. Recheck authorization for the actual scope, not names alone.
6. **Save real prerequisites.** For `blocks`, the blocker is `from` and the blocked work is `to`.
   Parentage means composition, not sequencing. Do not add blanket platform-to-platform release
   dependencies to express shared product membership.
7. **Read the result back.** `get_tasks` must show the intended `projectId` and `parentTaskId` for
   each child and the actual children of its feature. Check each project's membership, team, and
   milestones, plus dependency direction. Report skips and partial results. After an uncertain
   outcome, inspect saved records before retrying creation or repeating writes.

For an authorized reorganization, move existing tasks rather than making mirrors. Inspect parent
completion effects when linking or moving children, particularly already-completed work. If the
current service cannot preserve cross-project parentage, report the capability gap and keep the
intended mapping as a proposal; do not silently replace it with unrelated tasks or claim success.

## Check the plan before presenting it

- Can a product owner understand the experience, selected platforms, and acceptance without reading
  implementation details for every client?
- Can a platform team or agent find one coherent, executable delivery scope with the necessary
  product context?
- Does each implementation task exist once with the intended project and explicit feature parent?
- Are shared prerequisites distinguished from the independent work each platform can ship?
- Do platform milestones, product acceptance, and release claims reflect different responsibilities?
- Have actual saved relationships been verified, rather than inferred from a diagram or task title?
