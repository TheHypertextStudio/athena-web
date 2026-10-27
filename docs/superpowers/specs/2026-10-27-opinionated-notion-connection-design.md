# Opinionated Notion connection design

**Status:** Proposed design; implementation and provider acceptance remain outstanding.

**Intent:** One collaborator plans in Docket while teammates understand, organize, and execute the same work entirely in Notion. The connection supplies a maintained organizational work experience, including its relationships, navigation, useful views, and everyday editing behavior.

**Companion:** [Implementation plan](../plans/2026-10-27-opinionated-notion-connection.md).

## 1. Product contract

A teammate can answer “what matters, what needs me, and where does this belong?” without understanding Docket, the sync, or Notion database construction. Opening a record explains its purpose and offers useful adjacent work. Creating work from a contextual view establishes real relationships. Changes survive the next sync and have the same domain effects as equivalent changes in Docket.

The organization owner chooses what to share, reviews how existing sources will be used, and connects the workspace. Teammates keep their Notion accounts, bookmarks, documents, and working habits. No Docket account is required for a teammate to perform an operation authorized through the connection's scoped external-actor policy.

### Success criteria

- Teammates navigate from an initiative to contributing programs/projects and into actionable work, and back to context, entirely in Notion.
- People create and edit tasks, projects, programs, initiatives, milestones, and cycles in the permitted scope. People/team/label administration follows the manager policy in section 6.
- Relationships, ownership, lifecycle transitions, dates, updates, and resources have consistent meanings across both products.
- Existing useful content, page URLs, layouts, templates, comments, attachments, and custom properties survive adoption and subsequent syncs.
- Access, incomplete data, ambiguity, rejected edits, and delayed synchronization never become silent clearing, invented relationships, or a success claim.
- Every row, view, linked block, and source has one durable identity; retrying does not create another organizational work system.

### Anti-goals

Do not require teammates to visit Docket, expose a configuration console as their workspace, construct a second parallel set of trackers by default, or force every relationship into one hierarchy. Do not make task completion stand for strategic impact. Do not expose personal planning, billing, credentials, private drafts, or agent control through shared work pages.

## 2. Evidence and assumptions

The reference workspace was inspected read-only. Its original task/project/team sources already contain useful relationships, layouts, personal views, a project board/timeline, and computed properties. A separate area contains another nine-kind source set. Names overlap while schemas differ. An existing project status groups cancellation with unfinished work; source status groups alone are therefore insufficient for a lossless lifecycle mapping.

These observations change the design: preserve and extend existing structures, compare competing source bindings, and make explicit mappings for non-equivalent semantics. They do not prove which source set the team actively uses, whether two records are duplicates, or whether an existing formula is correct. The implementation must measure these through discovery and a concrete adoption preview.

Exact page URLs, identifiers, source excerpts, sampled work, and organizational relationships belong in a private reference appendix outside this repository. Repository fixtures must be synthetic. No live source was changed in preparing this design.

Existing code has two independent modes: a linked-database task connector and a nine-kind designed mirror. The designed catalog gives tasks/projects limited pull-back and projects other kinds. Its schema adapter emits one-sided relations; its port has no view operations; computed properties are excluded. Description writes request whole-page Markdown replacement. Some identity support is newer than the prose sync spec; implementation must follow the current owning code.

## 3. Approaches and decision

| Approach                                                      | Benefit                                                                   | Cost                                                                     | Decision                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------- |
| Adopt existing sources and add a maintained native experience | Preserves links, content, and habits; supports teams already using Notion | Requires schema comparison, alias reconciliation, and careful ownership  | Recommended default                               |
| Create a clean, complete workspace from a curated template    | Predictable starting point for an empty workspace                         | Requires migration and can fragment an established workspace             | Offer only when the owner chooses a new workspace |
| Keep a data mirror and document manual setup                  | Smallest engineering change                                               | Leaves teammates dependent on database knowledge and ongoing maintenance | Does not meet the product contract                |

The recommended approach is a design decision for review, not a claim that the owner has approved a particular source mapping or live mutation. Native page-layout customization is an optional enhancement; the automatic experience uses public API-created linked views and ordinary Notion blocks.

## 4. Information architecture

### Organization entry

Improve the chosen existing home page with one owned “Work” section. Its primary routes are **My work**, **Teams**, **Initiatives**, and **Projects & programs**. Preserve existing organizational orientation and resource links. A compact “Needs attention” view contains actionable exceptions only; do not manufacture charts or portfolio statistics. Supporting databases remain reachable without requiring a gallery of every entity kind.

Preserve an existing relative-to-current-user personal view. Creating a replacement dynamic “me” filter is an API capability probe; if unavailable, retain native UI configuration as one owner setup step. Never substitute the connection owner's identity for every viewer. People without a native account match can navigate through their People page and team views without losing attribution.

### Record experiences

| Record     | First content                                                   | Adjacent work and default presentation                                                                                    | Ordinary actions                                                                                    |
| ---------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Initiative | Intended change, owner, health, target timeframe, latest update | Contributing projects/programs; child initiatives and parent when present; relevant resources                             | Edit intent, report an update, connect/create a contribution within permission                      |
| Program    | Operating purpose, owner, current health and latest update      | Active projects, direct operating tasks, upcoming checkpoints, useful resources                                           | Add work, connect initiatives, report an update; no artificial completion percentage                |
| Project    | Outcome, lead, status, target timeframe                         | Tasks table and optional status board, milestones, dependencies, contributing initiatives/program, updates/resources      | Create/move work, assign, change status, add a milestone/update/resource                            |
| Task       | Actionable title, assignee, status, due date, parent context    | Description, subtasks, blockers/dependents, relevant links and discussion                                                 | Create, assign, schedule, change state, move or relate using actual domain constraints              |
| Team       | Purpose and people                                              | Current projects and team tasks; programs derived through supported project/responsibility links; current cycle when used | Find work, add a task, open a colleague; membership changes require manager authority               |
| Person     | Display name, team context, native Notion identity when matched | Assigned tasks, led projects, owned initiatives/programs                                                                  | Open responsibilities; managers maintain directory/identity, never grant access through a text edit |
| Cycle      | Team, date window, status                                       | Committed tasks with remaining/completed work separately                                                                  | Plan or remove tasks, adjust window with authority; no second recurrence engine                     |
| Milestone  | Dated checkpoint and its project                                | Associated tasks and project context                                                                                      | Edit checkpoint/date and place compatible tasks                                                     |
| Label      | Name, meaning, optional group/team                              | Filtered related work across supported kinds                                                                              | Apply/remove a label; managers edit the taxonomy                                                    |
| Update     | Author, publication time, subject and narrative                 | Lives in a chronological Updates view on its subject                                                                      | Draft/publish a new update through the typed publication protocol in section 6                      |
| Resource   | Title, source link, readable metadata                           | Relevant work and existing resource collections                                                                           | Attach an existing reference or add a URL; permission to see a reference does not grant file access |

Views use existing workspace vocabulary and fields. Put at most three or four important properties before the narrative; hide administrative mappings. Retain the reference layouts unless the owner chooses a layout change. Inline linked views are the automatic baseline. Boards/timelines are alternate views inside the same linked container, not duplicate task lists.

Empty sections offer a real contextual create action only after that journey is provider-verified. Otherwise show an honest empty state with a link to the relevant source and required relationship visible. Do not ship a “New” action that creates orphan work silently.

### Relationship semantics

Containment and contribution stay distinct. A project may belong to a program and contribute to multiple initiatives. A program may contribute to multiple initiatives. Initiatives may nest within the workspace's allowed depth. Tasks can belong directly to a program or to a project under the existing domain rules; the UI must not invent a required project. Teams, cycles, milestones, labels, ownership, and dependencies provide separate dimensions.

Use the current relationship catalog in `domains/work/src/relation-contract.ts` and owning API commands. Do not infer unsupported edges from visual nesting. Initiative pages derive relevant tasks through their connected work; those views must not create a new canonical Task–Initiative membership. Deduplicate work reached through multiple contribution paths.

## 5. Native capabilities and hard boundaries

Public API documentation was checked on 2026-10-27. Context7 was quota-limited during the preceding investigation; these findings use Notion's official reference directly.

| Capability                  | Design use                                                                    | Boundary                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Reciprocal relation schemas | One relationship with forward/reverse properties; retain returned IDs         | Access to both sources is required; existing pairs must be discovered before creation               |
| Views API                   | Filtered linked lists, boards, timelines and visible property configuration   | Different view types expose different settings; dynamic defaults/relative filters require probes    |
| Rollup/formula schemas      | Notion-maintained presentation summaries                                      | Computed values are not written back as authoritative domain fields                                 |
| Page layout builder         | Optional owner-configured pinned properties and native page tabs              | No public layout endpoint was found in the index or page/database/data-source update schemas        |
| Database templates          | Preserve existing defaults and apply a selected template to API-created pages | Application is asynchronous; wait for completion before depending on its content                    |
| Comments                    | Preserve native discussions and synchronize supported page-level discussion   | Complete resolved/selected-text discussion fidelity is not promised                                 |
| Native status               | Reuse native task status and reviewed option-to-domain mapping                | Preserve custom options and distinguish canceled/completed; do not migrate existing selects blindly |

Sources: [views](https://developers.notion.com/guides/data-apis/working-with-views), [property schemas](https://developers.notion.com/reference/property-object), [schema updates](https://developers.notion.com/reference/update-data-source-properties), [templates](https://developers.notion.com/guides/data-apis/creating-pages-from-templates), [comment guide](https://developers.notion.com/guides/data-apis/working-with-comments), [comment endpoint](https://developers.notion.com/reference/create-a-comment), [Markdown updates](https://developers.notion.com/guides/data-apis/working-with-markdown-content), [property pagination](https://developers.notion.com/reference/property-item-object), [native layouts](https://www.notion.com/help/layouts).

The comments guide and endpoint differ on starting block discussions. Follow the specific endpoint for a capability probe; only page-level creation/replies with verified behavior enter the release contract. A missing resolved comment is not evidence of deletion.

## 6. Editing and authority

### Field ownership

Every property has one mode: **shared editable**, **Docket-derived**, **Notion-local**, or **computed**. Preserve Notion-local properties untouched. Put derived information in clearly described summaries; where Notion cannot protect a field, an attempted edit creates an actionable issue rather than silently disappearing. Do not use the old per-entity projection revert behavior as the new end-user contract.

| Kind                       | Shared edits in the completed release                                                             | Explicitly bounded operations                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Tasks/projects             | Names, descriptions, reviewed statuses/priorities/dates, ownership, supported relationships       | Domain transitions and relationship commands emit the same side effects as Docket                   |
| Initiatives/programs       | Purpose, names, status, owner, health via updates, dates where supported, contributions/hierarchy | Initiative depth/cycles, access and program lifecycle use owning rules                              |
| Cycles/milestones          | Names, supported dates/status, valid task membership                                              | Cycle/team and milestone/project compatibility are enforced                                         |
| Teams/people/labels        | Manager-authorized directory and taxonomy edits; ordinary people can use their relationships      | No membership, access grant, account creation or billing effect from matching a name                |
| Updates/comments/resources | Explicit new publication/association; supported page-level comment edits                          | No repost loops, impersonated authors, implicit file publication, or whole discussion-history claim |
| Templates/schedules        | Show applicable published templates and a readable recurrence summary beside generated work       | Docket remains the sole occurrence generator; editing a summary does not reschedule anything        |
| Agent activity             | Relevant permitted outcome attribution on the work/update                                         | No tokens, private prompts/transcripts, approvals or agent execution controls                       |

Default simultaneous same-field conflicts retain the existing Docket-wins rule with the losing value preserved and an owner-visible issue. Merge non-overlapping field changes using per-field anchors. For relation sets use a three-way set merge when changes are disjoint; conflicting single-valued moves or add/remove of the same edge use the explicit conflict policy. A reverse relation edit is normalized to the same canonical operation, never a second writer.

### Identity and access

Authorize every pull and every export against the chosen publication scope, Docket permissions, connection capabilities, and a bounded connection principal. The owner explicitly grants that principal ordinary shared-work operations on selected sources/records. It never inherits the owner's unrestricted rights. A teammate may have an org-scoped external identity without a Docket account; a reviewed Notion-user mapping supplies attribution, not additional permission. Never match by display name.

A page snapshot's last editor is observed provenance, not proof of who authored every field change. Multiple human/automation edits can coalesce between reads. Execute ordinary permitted changes as the connection principal, retaining source object/revision and observed editor with an explicit attribution-confidence field. Do not impersonate that editor or apply their higher privileges. Privileged membership, access, publication-scope and identity-binding changes require independently authenticated operation-level authorization; a changed cell or last-editor snapshot cannot supply it. Until such a native authorization path exists, keep those proposals pending for the authenticated connection owner to review in Docket. Ordinary teammates still perform everyday work in Notion alone.

The public API cannot establish that arbitrary Notion sharing exactly mirrors Docket permissions or reliably detect every external sharing change. The owner-reviewed audience is a disclosure boundary, not a live ACL mirror. Export only material approved for that audience, including linked titles, counts, people, and resources. Private records stay out. Recheck Docket scope, locally configured audience revisions and detectable provider access before writes; suspend affected projection on loss or uncertainty. Explain to the owner that changing native sharing can disclose already-published material. Retraction cannot undo that disclosure, so this audience gate precedes the first write.

Team/membership and directory operations require manager authority with operation-level proof. Responsibility fields also support Docket team actors: represent a responsible person through the People/native-person binding and a responsible team through a separate Teams relation, with exactly one canonical assignment selected. Preserve an adopted source's existing representation until reviewed. Both populated is an ambiguity, not permission to choose one; neither an unmatched person nor a team assignment may be cleared or converted to a human by the mirror. Assignment never creates seats or memberships. Automation provenance remains explicit when observed, without assuming all changed fields came from the last observed bot.

### Publication and dates

An update page is a draft until its explicit publication field is set to **Publish**. Freeze the source revision, validate subject/body/health and the connection's allowed publication scope, call the existing update publication workflow as the connection principal, and bind the result by source ID. Show publication by the connection with source/observed-editor provenance; verified human authorship requires stronger evidence than last editor. Subsequent draft edits never republish automatically; revisions use the supported update operation. Keep publication state separate from narrative. Resource URL additions call the existing resource association flow; an upload needs the existing attachment workflow and permissions.

Preserve date-only versus timed dates and timezone. Docket's month/quarter/half-year/year targets must carry a human-readable timeframe and a stable precision mapping; never round-trip an approximate boundary as an exact deadline. Keep incompatible source fields local until the owner reviews a lossless mapping. Qualitative effort sizes do not become minutes through an invented conversion.

## 7. Discovery, adoption and migration

1. Discover all accessible candidate sources, views/templates, relation targets, source ownership, and the existing Docket provenance/mirror bindings. Identify the connected workspace by verified provider identity. Public-API page layouts are opaque/unavailable; preserve them unchanged. Optional owner/MCP layout inspection is review evidence and never an activation prerequisite.
2. Produce a read-only adoption manifest: chosen home, sources per kind, primary create destination, aliases, field/status/person maps, proposed additive objects, affected audience, preserved local fields, ambiguities, and operations that cannot round-trip. Use sample rows and bounded counts with completeness indicators.
3. Review a page-level preview of the resulting Notion experience and a concrete before/after change list. Require selection for competing source sets, duplicate matches, mismatched status semantics, and publication audience. Do not choose by database title, parent-page name, or most recent edit alone.
4. Adopt existing record IDs and page URLs where provenance proves a match. Suspected duplicates remain unresolved. Maintain canonical and alias identities across legacy and designed sources; old links continue working. Only the selected canonical page accepts shared-field ingestion and gets managed presentation by default. Preserve alias content/URLs, add a reviewed link to the canonical page, and preserve subsequent alias shared-field edits as owner-review proposals. Managed relations target canonical pages. No automatic alias writer or content overwrite is enabled. Do not move/delete/merge legacy content automatically.
5. Add missing relation pairs, properties, owned content sections, and views in resumable operations. Create sources only where no selected source exists. Perform scalar/schema work before relation work and record counterpart IDs before projection.
6. Import permitted source records, reconcile relationships in a second pass, then enable export. One leased engine owns the selected bindings; atomically transfer each binding from legacy connector/mirror ownership to avoid two active writers. Retain compatibility readers until migration completes.
7. Activate by complete connected slice (a team and its initiative/program/project/task context), then expand. Keep unsupported or unreviewed scope pending; never label a nine-kind projection as a complete experience while ordinary higher-level edits are still reverted.

Mixed sources are normal during adoption. Views/rollups must cover the full selected canonical set. A Notion relation/view targets a particular source; if selected records span incompatible sources, render one clearly named view per source with deduplicated aggregate summaries or require explicit source consolidation approval. Never quietly count only the designed mirror. Cosmetic “one list” consistency cannot justify copying records.

## 8. Architecture and synchronization

Keep pure contracts/planning under `domains/connections/src/notion/workspace/`; provider details remain in SDK/in-memory adapters. API orchestration continues through the existing sync lease, generation wake, webhooks, and polling safety net. Extend those mechanisms rather than creating another scheduler.

Add a workspace-experience layer over existing source modes. Its proposed storage is:

- `notion_workspace`: integration, selected home/audience, manifest revision, activation state and policy.
- `notion_workspace_source`: many sources per kind, one primary create destination, stable property/status maps, provenance and legacy binding link.
- `notion_workspace_record`: canonical entity-to-page binding, source binding, aliases and per-field anchors; unique canonical identity per integration/kind/entity and unique provider page per integration.
- `notion_workspace_object`: owned section/block/container/view identity, role, last applied configuration and user overrides.
- `notion_workspace_operation`: durable provisioning/mutation intent, payload fingerprint, expected revision, provider result and recovery state.

Names are proposed, not existing tables. Additive migrations preserve old mirror/provenance rows. Keep private scope and role configuration server-side; no credentials or internal source IDs enter ordinary page content.

### Owned content

Adopted pages keep their existing content. The owner selects an existing description region only when its boundary is unambiguous; otherwise add a small **Overview** section and leave existing content local. Store block IDs and a complete-region anchor. Read/write only that region, not full-page Markdown. Task views, resources and updates have their own owned blocks. If a user moves/edits a section, retain its identity and merge by revision. Missing or duplicated boundaries require review; they never trigger whole-page replacement. New pages use the same ownership model.

### Pass ordering and recovery

Each leased pass checks scope and generation, recovers uncertain intents, reads changed source fields/owned regions completely, validates actor and domain commands, applies accepted changes, projects changed canonical fields, and reconciles missing presentation objects. Deferred references remain pending. Webhooks wake a pass; cursor polling repairs missed notifications. Display changes and rollup recalculation must not dirty canonical fields or cause echo loops.

Retain the existing approximately three-request-per-second pacing and 400-write pass budget as the initial operational ceilings. Prioritize user edits and identity/relationship recovery before decorative presentation repair. Persist budget exhaustion as unfinished work and resume. Store returned IDs before dependent operations. After timeout, discover by durable binding, creator, parent and fingerprint; no blind create retry or name-only recovery.

Missing permissions, incomplete pagination, unknown blocks, API warnings, asynchronous template jobs and unsupported computed results have explicit states. An absent row is not deleted. Provider trash is handled through reviewed archive rules; it does not cascade-delete Docket work. Restore and disconnect preserve authored work in both products. Disconnect disables writes and leaves Notion pages usable; deleting connection metadata must not delete domain work.

### Derived summaries

Start with counts, overdue work and explicit milestone dates. Completion is completed actionable leaf tasks divided by non-canceled actionable leaf tasks; zero denominator displays “No tasks” or “No active tasks,” never 100%. Show canceled counts separately. Exclude container parents from the denominator, deduplicate aliases and contribution paths, and state the included audience/source scope. Calendar-derived overdue work uses the workspace timezone. Use Notion rollups/formulas only when equivalent; otherwise publish a clearly derived scalar from Docket. Initiative/program health comes from updates and outcome evidence, not task percentages.

## 9. Connection-owner experience

Replace table-by-table design as the default entry with three stages: **Choose existing work**, **Review the Notion experience**, **Connect**. Keep the table designer as an advanced tool for exceptions. The preview shows the selected home, an initiative, a program, a project, a task, and team/person navigation using authorized real samples; unavailable samples are labeled. Show changes to existing content and ordinary teammate actions, not internal field keys.

Connection status distinguishes **Ready**, **Syncing**, **Needs attention**, and **Paused**, with a meaningful last-success time. The owner sees specific affected work and a repair action. Ordinary teammates see a concise local note only where a rejected operation needs their action; avoid per-sync comments or banners on every page. Preserve losing edits and provide a direct path to resolve them in the chosen Notion work area.

## 10. Delivery and acceptance

| Gate              | Required evidence                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Discovery         | Private reference inventory; synthetic duplicate-source/status/date fixtures; approved manifest before live writes |
| Preservation      | Repeated description/schema edits preserve user notes, child databases, attachments, old URLs and existing views   |
| Relationships     | Every supported relationship direction converges; no duplicate records or double writers after interruption/retry  |
| Complete model    | All nine core kinds have useful pages and their promised editing behavior; updates/resources are usable in context |
| Access            | Non-Docket teammate succeeds within granted scope; private data and unauthorized operations never export/apply     |
| Native experience | New-to-structure teammate completes the journeys below in Notion alone without database-construction guidance      |
| Operations        | Webhook loss, rate limit, permission loss, schema drift, timeout, restart, restore and disconnect preserve work    |

Native journeys cover: find personal work; navigate initiative → contributing program/project → task → initiative; create a contextual task; move it from either relation side; plan a compatible cycle/milestone; create and connect a project/program/initiative; publish an update; attach a resource; use a team/person page; inspect a blocker; recover a rejected edit; retain a user's note through a Docket edit; and continue using Notion after disconnect.

Validate rendered Docket setup at desktop/phone widths in both themes with keyboard/overflow checks. Validate rendered Notion pages on desktop and mobile; automated API state is not navigation or craft acceptance. Conduct a small observed teammate session: each journey succeeds without Docket, schema instruction, or maintainer intervention. Record observed confusion and correct the design before calling the experience complete.

Local tests, hosted checks, isolated provider acceptance, real teammate usability and production rollout are separate gates. This request covers design and planning only. The implementation plan is ready for execution review; applying changes to the reference workspace requires the owner to approve its concrete manifest.
