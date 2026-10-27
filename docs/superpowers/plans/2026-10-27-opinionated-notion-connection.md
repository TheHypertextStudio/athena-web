# Opinionated Notion Connection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Use superpowers:subagent-driven-development only when the user selects delegated execution. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a team use Notion alone across Docket's shared work model while another collaborator manages the same work in Docket, preserving an established workspace.

**Architecture:** Add an adoption-aware workspace-experience layer to the existing connection domain, SDK/in-memory adapters and leased synchronization spine. Normalize shared edits into authorized domain commands; manage Notion presentation separately from canonical fields and user content. Transfer existing bindings in place rather than operating two writers or creating duplicate work.

**Tech Stack:** TypeScript, Zod, existing Notion SDK and public REST API `2026-03-11`, Hono, Drizzle/Postgres/PGlite, Vitest and Playwright; existing typed query layer and `@docket/ui` for owner setup.

**Spec:** [Opinionated Notion connection design](../specs/2026-10-27-opinionated-notion-connection-design.md). Read both documents before implementation.

## Global Constraints

- No Docket account is required for a teammate to perform an operation authorized through the connection's scoped external-actor policy.
- Existing useful content, page URLs, layouts, templates, comments, attachments, and custom properties survive adoption and subsequent syncs.
- No private source identifiers or organizational content enter repository fixtures, documentation, commits, or public logs.
- Default simultaneous same-field conflicts retain the existing Docket-wins rule with the losing value preserved and an owner-visible issue.
- No public layout endpoint is assumed. The automatic baseline is linked views and ordinary Notion blocks.
- Keep per-field anchors and ownership boundaries. No whole-page replacement on adopted or managed experience pages.
- Retain the existing approximately three-request-per-second pacing and 400-write pass budget as the initial operational ceilings.
- Docket remains the sole occurrence generator. Personal plans, billing, credentials, private drafts and agent controls stay outside shared projection.
- Use additive migrations, scoped publication, existing mutation/authorization workflows and one leased writer per binding.
- No live reference-workspace mutations until its concrete adoption manifest is approved. No PRs; follow repository checks, atomic staging/commit and linear-history rules.

## Review Focus

1. Overlapping legacy/designed sources contain same-named records and partial provenance: adoption must preserve identity and never guess a merge (Tasks 1, 5, 11).
2. A teammate has no Docket account, human/bot edits coalesce, or a responsibility points to a team actor: authority and attribution must remain distinct without impersonation or lost assignment (Tasks 2, 4, 6, 9).
3. A person edits/moves a content section while a create request times out: notes survive and retry never creates duplicate views/blocks (Tasks 3, 7, 11).
4. Cancellation, approximate targets and unknown effort sizes do not match familiar field names: lifecycle/date/estimate semantics stay lossless (Tasks 4, 8).
5. Notion sharing, cursor completeness or API capabilities change: no private title/count leaks, empty-value clears, unsupported controls or false completion (Tasks 1, 2, 7, 12).

## Delivery structure

Deliver one coherent feature branch with the following reviewable slices. Each slice carries its tests, documentation and migration changes; commit after its affected checks pass. Integrate/push once per coherent delivery under repository policy. Do not mark the connection ready before all gates in Task 12 pass.

| Task | Deliverable                                                    | Dependencies |
| ---- | -------------------------------------------------------------- | ------------ |
| 1    | Read-only adoption manifest and additive binding storage       | None         |
| 2    | External-actor authority and publication boundary              | 1            |
| 3    | Non-destructive description sections and template handling     | 1            |
| 4    | Lossless status, date, priority and person field mappings      | 1, 2         |
| 5    | Canonical reciprocal graph across all selected sources         | 1, 2, 4      |
| 6    | Core model create/edit/relationship round-trip                 | 2, 3, 4, 5   |
| 7    | Native home and complete model page/view experience            | 3, 5, 6      |
| 8    | Honest scoped summaries                                        | 4, 5, 7      |
| 9    | Updates, page discussion and contextual resources              | 2, 3, 5, 7   |
| 10   | Template/recurrence/activity context without duplicate engines | 6, 7, 9      |
| 11   | Owner review, migration activation, repair and rollback        | 1–10         |
| 12   | Isolated provider acceptance and observed teammate acceptance  | 11           |

Dependencies are prerequisites, not a request to spawn parallel agents. Independent slices may be implemented sequentially in this chat. Do not invent dates, estimates or staffing commitments from this sequence.

## Verification execution

All installation, build, test and browser-stack lifecycles must run under the installed capacity mediator. Use an owner-specific artifact directory under `/Volumes/WillieDrive/CodexScratch`, retention root `/Volumes/WillieDrive/CodexScratch`, `--max-retained-gib 64`, `--volume /Volumes/WillieDrive 100`, `--wait-seconds 300`, and honest `--planned-gib`/`--write-budget` estimates for internal and external filesystems. Keep one queued invocation through its terminal result; missing mounts defer it. Never override shared Cargo/pnpm configuration.

The `Run:` commands below are the commands inside that guard. Before installation inspect the affected dependency scope and mounted capacity. Install explicitly with `pnpm --filter @docket/connections... --filter @docket/api... --filter @docket/web... --filter @docket/db... install --frozen-lockfile`; shrink filters for a narrower slice. Declare actual dependency/cache writes, not zero. Do not implicitly install during a check.

Before a browser workflow, read `docs/engineering/ui-verification.md`; use its existing `scripts/dev-stack.sh`, session and screenshot tools, then stop/reset the seeded database within the same guarded workflow. API tests must run against the expected clean database. Full provider tests use a separate explicitly selected Notion sandbox, never the reference workspace. Local mock tests do not establish provider or teammate acceptance.

For every task: write the named behavioral tests, run them and observe the expected regression, implement, then rerun only affected tests/checks. Missing exports may establish an initial red state; assertions must subsequently exercise behavior. Use `pnpm exec turbo run typecheck lint --filter=@docket/connections --filter=@docket/api` with filters narrowed/expanded to changed packages. Run affected builds when runtime code changes. Record evidence against the source checked and do not repeat it merely after a conflict-free rebase/commit.

Commit each completed slice with `git restore --staged . && git add <explicit paths> && git commit -F <message-file>`. Use a valid scope, substantive body and agent trailer. Never commit failing checks or raise complexity debt. Documentation-only preparation does not establish any implementation gate.

## Shared contracts and file ownership

Create these focused public modules under `domains/connections/src/notion/workspace/` and expose explicit package subpaths:

- `contract.ts`: Zod schemas/types for `NotionWorkspaceSnapshot`, `NotionAdoptionManifest`, `NotionWorkspacePolicy`, `NotionWorkspaceBinding`, `NotionWorkspaceCommand`, `NotionWorkspaceIssue`, `NotionWorkspaceObject`, `NotionProvisionIntent`, `NotionWorkspaceMutationResult`.
- `port.ts`: `NotionWorkspacePort`, a companion to `NotionMirrorPort`, for schema discovery, complete property reads, views, owned block sections and supported discussion I/O. Exact method groups are owned by Tasks 1, 3, 5, 7 and 9 below.
- `adoption.ts`, `scope.ts`, `fields.ts`, `relations.ts`, `experience.ts`, `summaries.ts`, `publication.ts`, `context.ts`: pure decisions. No credentials, database access, SDK clients or route imports.

`contract.ts` defines entity kinds `task | project | initiative | program | team | person | cycle | milestone | label | update | resource`. Existing core IDs remain existing domain IDs. Binding IDs are opaque connection-domain IDs. Source object IDs are provider IDs scoped by integration. Commands form a discriminated union: `create`, `edit`, `relate`, `archive`, `restore`, `publish_update`, `revise_update`, `attach_resource`, `publish_comment`, `revise_comment`. Each carries source identity/revision, resolved actor/automation principal, field changes, expected canonical anchors and operation fingerprint. Administrative changes use `edit`/`relate` with a required manager capability, not a separate unauthenticated path.

Storage goes in new `packages/db/src/schema/notion-workspace.ts` with the five tables defined by the spec. Register it through existing schema exports; choose the next migration number at implementation time. API implementation lives in `apps/api/src/services/notion-workspace/`, split by the same responsibility names. Existing `notion-mirror*.ts` routes delegate gradually through the compatibility bridge rather than being expanded into another monolith.

### Task 1: Discover and review adoption without changing Notion

**Files:** Create workspace `contract.ts`, `port.ts`, `adoption.ts`; SDK/in-memory `notion-workspace` adapters; `apps/api/src/services/notion-workspace/discovery.ts`; DB schema/migration; modify connection exports and schema index. Tests: `domains/connections/tests/notion-workspace-adoption.test.ts`, `notion-workspace-contract.test.ts`, `packages/db/tests/notion-workspace-bindings.test.ts`, `apps/api/tests/services/notion-workspace/discovery.test.ts`.

**Interfaces:** `discoverWorkspace(input: { organizationId: string; integrationId: string; actorId: string }): Promise<NotionWorkspaceSnapshot>`; `planNotionAdoption(snapshot: NotionWorkspaceSnapshot, policy: NotionWorkspacePolicy): NotionAdoptionManifest`. Manifest contains a revision/fingerprint, candidate/selected sources, primary destination per kind, canonical/alias evidence, proposed operations, completeness and blocking issues. `NotionWorkspacePort.discoverSource(sourceId: string)` and paged discovery results carry explicit completeness. Layout discovery is `unsupported` through the public API; optional owner/MCP evidence is separate and never required for activation.

- [x] Write tests `same_names_do_not_merge`, `provenance_preserves_page_identity`, `two_sources_require_primary_selection`, `partial_discovery_cannot_activate`, `source_access_loss_is_not_empty`, `opaque_layout_does_not_block_adoption` and tenant-unique binding tests; assert zero provider writes during discovery.
- [x] Run `pnpm --filter @docket/connections test -- tests/notion-workspace-adoption.test.ts tests/notion-workspace-contract.test.ts` and the focused API/DB files; record the missing behavior.
- [x] Implement the contracts, additive storage and read-only comparison. Import existing mirror/provenance facts without activating a writer or changing native schemas. Store audience selection as unresolved until reviewed; no global publishing default.
- [x] Rerun those tests plus affected package typecheck/lint and migration checks. Verify the synthetic fixture represents duplicate source sets, not actual private IDs or titles.
- [x] Commit `feat(notion): review existing workspace adoption` with its supporting docs and migration.

### Task 2: Authorize external teammates and restrict export audiences

**Files:** Create `workspace/scope.ts`, `apps/api/src/services/notion-workspace/authority.ts`, `scope.ts`; extend existing `apps/api/src/lib/identity/notion-source-people.ts`/source-person services only through shared identity rules. Tests: `domains/connections/tests/notion-workspace-scope.test.ts`, `apps/api/tests/services/notion-workspace/authority.test.ts`.

**Interfaces:** `resolveNotionPrincipal(input: { integrationId: string; sourceUserId: string | null; operation: NotionWorkspaceCommand['type'] }): Promise<NotionPrincipalResolution>`; `authorizeNotionCommand(command: NotionWorkspaceCommand, policy: NotionWorkspacePolicy): Promise<NotionAuthorizationResult>`; `planNotionExportScope(snapshot: NotionWorkspaceSnapshot, policy: NotionWorkspacePolicy): NotionExportScope`. Define result unions here: bounded connection principal plus observed-editor provenance/confidence, or typed pending/denied issue. Privileged operations also require an independently authenticated approval binding to exact operation/revision; snapshot last editor never provides that proof. No provider exception text enters UI.

- [ ] Test `external_actor_without_account_can_edit_allowed_work`, `unknown_editor_never_inherits_owner`, `bot_edit_keeps_automation_origin`, `coalesced_human_bot_edits_do_not_escalate_authority`, `directory_edit_requires_operation_approval`, `private_related_title_and_count_are_not_exported`, and `configured_audience_revision_stops_affected_writes`. Assert no promise of detecting arbitrary native sharing changes.
- [ ] Run the new focused domain/API files and verify the gaps before implementation.
- [ ] Implement the bounded connection principal and source identity/provenance mapping using existing identity/access services. No automatic account/seat/team membership from a People row. Validate source, target and publication audience for every mutation/export, including derived summaries. Hold privileged changes for exact authenticated owner review until a trustworthy native operation-authorization path exists.
- [ ] Verify denied operations preserve source input and create an owner-actionable issue; prove no field or metadata escapes in the private-record tests. Run affected identity/authz regressions and package checks.
- [ ] Commit `feat(notion): authorize scoped external collaboration`.

### Task 3: Preserve page content and manage descriptions by region

**Files:** Create `workspace/content.ts`, `apps/api/src/services/notion-workspace/content.ts`, SDK/in-memory section support; modify `domains/connections/src/notion/adapters/notion-sdk-client.ts`, `apps/api/src/routes/notion-mirror-body.ts` through a compatibility switch. Tests: `domains/connections/tests/notion-workspace-content.test.ts`, `apps/api/tests/services/notion-workspace/content.test.ts`; extend existing mirror-body tests.

**Interfaces:** `NotionWorkspacePort.readOwnedSection(object: NotionWorkspaceObject): Promise<NotionOwnedSectionRead>` and `writeOwnedSection(intent: NotionProvisionIntent): Promise<NotionWorkspaceObject>`; define complete/incomplete/missing/conflicted read states and anchored block identity in this task. `reconcileNotionDescription(input: NotionDescriptionInput): Promise<NotionDescriptionResult>` consumes a bound region, expected revision and canonical description; returns applied/pending/conflict.

- [ ] Test `description_edit_preserves_child_database_notes_and_attachments`, `moved_section_retains_identity`, `missing_or_duplicate_boundary_requires_review`, `partial_body_never_clears_description`, `template_application_waits_before_section_creation`, and `timeout_recovery_does_not_duplicate_section`.
- [ ] Run the focused files and existing `apps/api/tests/routes/notion-mirror-body.test.ts` to establish regression coverage.
- [ ] Implement block-ID-owned regions and additive adoption. Leave pre-existing bodies local unless an unambiguous region is selected. Handle asynchronous templates and Markdown warnings explicitly. Never send `allow_deleting_content: true` to bypass a preservation failure.
- [ ] Rerun content tests and SDK transport coverage; assert exact preservation of unrelated block IDs. Run affected checks.
- [ ] Commit `fix(notion): preserve native page content during sync`.

### Task 4: Make field meanings lossless across existing schemas

**Files:** Create `workspace/fields.ts`, `apps/api/src/services/notion-workspace/fields.ts`; extend SDK schema support and person resolution; bridge `notion-mapping.ts` and current mirror catalogs. Tests: `domains/connections/tests/notion-workspace-fields.test.ts`, `apps/api/tests/services/notion-workspace/fields.test.ts`, SDK protocol tests.

**Interfaces:** `planNotionFieldMapping(snapshot: NotionWorkspaceSnapshot, manifest: NotionAdoptionManifest): NotionFieldMappingPlan`; `decodeNotionFields(input: NotionDecodeInput): NotionDecodedFields`. Define stable property/option/status/person mappings, date precision metadata and unknown-value states. No best-effort conversion of an unsupported value.

- [ ] Test cancellation in a To-do group, two completed options with different domain meanings, status rename by stable ID, date-only/timezone preservation, quarter/year target round-trip, unknown effort sizes, multi-person ambiguity, preserved unmatched external person IDs, team-actor responsibility and conflicting person/team cells. Map responsibility through a discriminated person/team binding without clearing unmatched values.
- [ ] Run the new files and existing `packages/integrations/tests/notion/notion-mapping.test.ts`/connection SDK tests before changing mappings.
- [ ] Implement reviewed semantics. Reuse existing native status/people fields; new status schemas may configure options/groups through the documented API. Keep existing selects until the manifest approves conversion. Never remap `Canceled` through a generic open/closed inference.
- [ ] Verify mappings are identical after property renames and reject lossy edits without clearing either side. Run affected checks.
- [ ] Commit `feat(notion): preserve workspace field semantics`.

### Task 5: Maintain one canonical reciprocal work graph

**Files:** Create `workspace/relations.ts`, `apps/api/src/services/notion-workspace/relations.ts`, SDK relation/property-pagination support; extend binding storage and bridge loaders. Tests: `domains/connections/tests/notion-workspace-relations.test.ts`, `apps/api/tests/services/notion-workspace/relations.test.ts`, `notion-workspace-sdk-relations.test.ts`.

**Interfaces:** `planNotionRelations(snapshot: NotionWorkspaceSnapshot, manifest: NotionAdoptionManifest): readonly NotionRelationOperation[]`; `normalizeNotionRelationEdit(input: NotionRelationEditInput): NotionRelationDecision`; `applyNotionRelation(command: NotionWorkspaceCommand): Promise<NotionWorkspaceMutationResult>`. Relation decisions reference existing `RelationId`; extend the owning domain only for relationships it actually supports.

- [ ] Test existing reciprocal-pair reuse, counterpart-ID recovery after timeout, moves from either relation side, more than 100 related rows, three-way set merging, missing-versus-empty target, mixed-source canonical/alias deduplication, `inactive_alias_edit_is_preserved_for_review`, `relations_target_canonical_page_after_adoption`, initiative depth/cycle rejection, cross-team cycle, foreign milestone, and direct program tasks.
- [ ] Run the new tests and existing mirror relation/value-resolution tests to show the missing behavior.
- [ ] Provision/adopt relation pairs by ID, write one canonical direction, and resolve aliases across selected sources. Only the selected canonical page ingests shared edits by default; preserve inactive-alias edits as review proposals and direct managed relations to canonical pages. Validate graph edges via current domain rules and authorizers. Never push a reverse collection wholesale from a truncated read. Preserve separate sources where consolidation is not approved.
- [ ] Assert repeated passes issue no graph writes; interrupted provisioning resumes without another counterpart. Run affected checks.
- [ ] Commit `feat(notion): synchronize the complete work graph`.

### Task 6: Round-trip core work through domain commands

**Files:** Create `apps/api/src/services/notion-workspace/commands.ts`, `mutations.ts`, `pull.ts`; extract shared mutation functions from existing task/project/initiative/program/cycle/milestone/team/label routes where necessary. Bridge existing mirror adoption/pull. Tests: `apps/api/tests/services/notion-workspace/mutations.test.ts`, `mutations-management.test.ts`, `mutations-conflicts.test.ts`.

**Interfaces:** `decodeNotionWorkspaceCommand(input: NotionSourceMutationInput): Promise<NotionWorkspaceCommand | NotionWorkspaceIssue>`; `applyNotionWorkspaceCommand(command: NotionWorkspaceCommand): Promise<NotionWorkspaceMutationResult>`. Results include applied/unchanged/pending/rejected/conflicted and stable reason, canonical revision and source anchors. `create` covers all nine core kinds under the role policy, not just Task/Project.

- [ ] Write a parameterized create/edit/restore suite across nine kinds, plus operation-approved manager membership/taxonomy edits, team-actor assignment, single-field conflict preservation, disjoint field merge, coalesced mixed-author edits, project move side effects, duplicate event idempotency and state completion/cancellation effects.
- [ ] Run the new API tests to establish failures; reuse route fixtures rather than source-reading assertions.
- [ ] Implement through shared business workflows, carrying external provenance and expected source/canonical revisions. Preserve journaled source writes before retries. Process relationships after dependent identities exist. Native row deletion follows scoped archive rules without destructive cascades.
- [ ] Verify actor/event/search/notification behavior matches an equivalent Docket command, and an unchanged polling pass emits nothing. Run affected domain/API checks.
- [ ] Commit `feat(notion): support native work editing across the model`.

### Task 7: Provision useful native pages and contextual views

**Files:** Create `workspace/experience.ts`, SDK/in-memory view adapters, `apps/api/src/services/notion-workspace/experience.ts`; extend owned-object storage. Tests: `domains/connections/tests/notion-workspace-experience.test.ts`, `apps/api/tests/services/notion-workspace/experience.test.ts`, `notion-workspace-sdk-views.test.ts`.

**Interfaces:** `planNotionExperience(snapshot: NotionWorkspaceSnapshot, manifest: NotionAdoptionManifest): readonly NotionExperienceOperation[]`; `NotionWorkspacePort.listViews`, `retrieveView`, `createView`, `updateView`, `deleteOwnedView` use typed `NotionWorkspaceView`/`NotionWorkspaceViewSpec` defined here. `reconcileNotionExperience(input: NotionExperienceInput): Promise<NotionExperienceResult>` applies missing owned objects within the shared budget.

- [ ] Test the complete record-experience matrix from spec section 4: correct data source/filter/property IDs, initiative contribution paths, program direct tasks, person/team responsibilities, Team-to-Programs derived through supported project/responsibility relationships, cycles/milestones, labels, empty states, mixed-source views, preserved user overrides and no duplicate creation after a lost response. Never invent `program.teamId`.
- [ ] Run focused domain/API/transport tests before implementation. Add a provider-contract fixture for unsupported relative “me” filters rather than assuming a UUID substitute.
- [ ] Provision the four home routes and record-specific linked sections. Use table as the primary actionable view and a status board where useful. Reuse existing views/layouts. Do not automatically create API-unsupported native page tabs or unverified creation defaults.
- [ ] In the isolated provider sandbox, prove contextual New persists the required relation and reflects back into Docket. If the native filter/template cannot guarantee this, keep the explicit relation visible and record the unsatisfied journey as a release blocker; do not claim contextual creation complete.
- [ ] Verify presentation customization survives canonical edits and repeat passes. Run affected checks; commit `feat(notion): provide native work navigation and views`.

### Task 8: Add honest summaries without manufacturing progress

**Files:** Create `workspace/summaries.ts`, `apps/api/src/services/notion-workspace/summaries.ts`; extend schema adapters for computed properties independently of value writeability. Tests: `domains/connections/tests/notion-workspace-summaries.test.ts`, `apps/api/tests/services/notion-workspace/summaries.test.ts`.

**Interfaces:** `summarizeNotionWork(input: NotionSummaryInput): NotionSummary`; `planNotionComputedProperties(input: NotionSummarySchemaInput): readonly NotionComputedPropertySpec[]`. Summary input requires complete scoped canonical rows; output includes counts, denominator, provenance scope/completeness and optional percentage. Computed specs never enter page-value mutation payloads.

- [ ] Test canceled-only and empty sets, parent/leaf deduplication, multi-initiative paths, mixed-source aliases, private work exclusion, workspace-midnight overdue behavior, partial/unsupported rollups and unchanged program health.
- [ ] Run those tests before implementation.
- [ ] Implement the exact denominator from spec section 8. Use ID-bound formulas/rollups where equivalent; use Docket-derived scoped values when Notion cannot express the union. Preserve existing formula properties and names; add only reviewed properties.
- [ ] Verify all source pages are paginated when needed, unsupported is not zero, and recalculation does not echo into canonical work. Run checks; commit `feat(notion): show scoped work summaries`.

### Task 9: Connect updates, discussions and resources to work

**Files:** Create `workspace/publication.ts`, `apps/api/src/services/notion-workspace/publication.ts`, `discussion.ts`, `resources.ts`; extend port/adapters for verified page-comment operations. Reuse existing `routes/updates.ts`, `comments.ts`, `project-resources.ts`, `initiative-resources.ts` workflows. Tests: `domains/connections/tests/notion-workspace-publication.test.ts`, API `publication.test.ts`, `discussion.test.ts`, `resources.test.ts`.

**Interfaces:** `planNotionPublication(input: NotionPublicationInput): NotionWorkspaceCommand | NotionWorkspaceIssue | null`; `syncNotionDiscussion(input: NotionDiscussionInput): Promise<NotionDiscussionResult>`; `syncNotionResourceAssociation(command: NotionWorkspaceCommand): Promise<NotionWorkspaceMutationResult>`. Bind provider publication/comment IDs and revision fingerprints; preserve author versus bot transport separately.

- [ ] Test draft edits do not publish, explicit Publish creates once, revision does not repost, health changes through update publication, page comments retain provenance/replies without impersonating the last editor, resolved-comment absence does not delete, forbidden resource links do not reveal metadata, and file upload never follows from a URL edit.
- [ ] Run the focused files before implementation; probe disputed discussion capabilities against the isolated provider and pin supported behavior in transport tests.
- [ ] Implement owned Updates/Resources sections, explicit publication state, supported page-level discussion and existing Library association flows. Preserve native selected-text/block discussions without claiming complete round-trip fidelity. Do not send Notion body data through another person's identity.
- [ ] Verify no recurring informational sync comments, no event echo, no duplicated attachments/publications. Run checks; commit `feat(notion): connect work updates and resources`.

### Task 10: Expose template, recurrence and activity context safely

**Files:** Create `workspace/context.ts`, `apps/api/src/services/notion-workspace/context.ts`; reuse existing work-template publication, recurrence and activity projections. Tests: `domains/connections/tests/notion-workspace-context.test.ts`, API `context.test.ts`.

**Interfaces:** `planNotionWorkContext(input: NotionWorkContextInput): readonly NotionExperienceOperation[]`. Inputs contain already-authorized published template metadata, occurrence/schedule summaries and permitted outcome attribution; no credentials, private draft bodies or agent session transcript.

- [ ] Test appropriate published template discovery, asynchronous native template application, generated occurrence identity, no double generation when a Notion repeating template is discovered, private template/schedule redaction and safe human/agent attribution.
- [ ] Run the new tests before implementation.
- [ ] Show useful context adjacent to work. Use existing creation workflows for applicable templates; preserve native template defaults reviewed in adoption. Report dual recurrence ownership for owner resolution before activation. Never activate a Notion automation as a second schedule engine.
- [ ] Verify summary edits cannot change schedules/access/agent controls. Run checks; commit `feat(notion): preserve work context in native pages`.

### Task 11: Review, activate and recover the workspace experience

**Files:** Create `apps/api/src/services/notion-workspace/activation.ts`, `recovery.ts`; new `apps/api/src/routes/notion-workspace.ts` OpenAPI routes and typed contracts; modify `routes/notion-mirror-reconcile.ts`, `notion-mirror-wake.ts`, connection route registration; create `apps/web/src/components/settings/notion/notion-workspace-review.tsx`, `notion-workspace-status.tsx` and adapt existing setup/controller. Tests: API `activation.test.ts`, `recovery.test.ts`, route `notion-workspace.test.ts`, web `notion-workspace-review.test.tsx`.

**Interfaces:** `activateNotionWorkspace(input: { integrationId: string; manifestRevision: number; manifestFingerprint: string; actorId: string }): Promise<NotionActivationResult>`; `runNotionWorkspaceSync(input: NotionWorkspaceSyncInput): Promise<NotionWorkspaceSyncResult>`. States are discovery/review/provisioning/active/attention/paused internally; owner copy is Ready/Syncing/Needs attention/Paused. Typed query definitions own all web reads/writes.

- [ ] Test stale manifest/access revisions block activation, unselected candidates remain untouched, lease ownership transfers atomically, legacy events route once, inactive-alias edits create preserved review proposals, managed relations target canonical pages, create timeout resumes by exact intent, 429/budget exhaustion resumes fairly, source loss never clears work, and disconnect/rollback preserve authored content.
- [ ] Run focused API/web tests to establish missing behavior.
- [ ] Build Choose existing work → Review the Notion experience → Connect using shared UI. Show authorized real sample pages and labeled unavailable samples, competing-source decisions, field semantics, audience and an additive change list. Keep detailed column design advanced. Persist durable operations and transfer one writer per binding; retain rollback checkpoints and compatibility reads.
- [ ] Exercise rollback by stopping projection, restoring only owned configurations still at the expected revision, and retaining new/user-edited work. Do not delete adopted sources, mappings needed for old links, or authored records. Test user override conflict reporting.
- [ ] Capture setup/review/status/ambiguity/error states at standard desktop/phone widths in both themes; check keyboard, overflow and accessible errors under the existing UI verification workflow. Run affected checks/builds; commit `feat(notion): activate and maintain adopted workspaces`.

### Task 12: Verify complete native use before rollout

**Files:** Create `apps/api/tests/acceptance/notion-workspace-provider.test.ts`, `apps/web/e2e/settings/notion-workspace-journey.spec.ts`, `docs/engineering/notion-workspace-acceptance.md`; update `docs/engineering/specs/notion-sync.md`, `notion-sync-reliability.md`, `README.md` and WORKLOG. Keep provider receipts, screenshots containing real content, source manifests and reference observations private.

**Interfaces:** A private acceptance manifest records selected sandbox identity, source/config revision, tested journeys and terminal results. This is execution evidence, never a task-description appendix. No public record fixture contains live IDs or private work.

- [ ] Add an isolated-provider suite for every native journey in spec section 10, every reciprocal direction, all nine core kinds, updates/resources and failure recovery. Fail tests on the exact unsafe state: duplicate identity, lost section, unauthorized write, orphan creation, unmerged accepted edit, or incomplete read treated as empty.
- [ ] Run the provider suite only after explicitly selecting a disposable sandbox and its bounded write scope. Inspect the resulting Notion UI on desktop/mobile. Verify fresh teammate access without a Docket account; API responses alone cannot pass the native-use gate.
- [ ] Run focused regression suites and affected Turbo checks/builds once against the final source. Separate local/mock, hosted, provider, usability and production evidence. No new on-every-push provider suite: use manual dispatch with one concurrency-limited job; document trigger multiplier (zero additional automatic runs), measured footprint and teardown.
- [ ] Conduct the observed teammate journeys in the approved reference slice after its concrete manifest is reviewed. Capture where people hesitate, cannot find context or need schema explanation; fix those failures before acceptance. Include manager and ordinary-member permissions without broadening access for testing.
- [ ] Verify archival/restoration, missed-webhook polling, schema rename, incomplete relation, rate limit, permission loss, simultaneous edits, restart during provisioning and disconnect. Recheck counts against the entire selected scope; never equate task completion with initiative success.
- [ ] Update docs with actual delivered field/direction support and known API boundaries. Complete WORKLOG only for verified work. Commit `feat(notion): verify the native workspace experience` after actual required checks pass.
- [ ] Review final integration authorization and rollout scope. Use the repository's direct linear integration workflow and one coherent delivery push; no PR. Apply only the approved reference manifest. A release remains incomplete until production state and teammate acceptance are separately verified.

## Acceptance checklist and implementation handoff

- [ ] Source selection and external identity mappings are concrete, reviewed and private.
- [ ] All record experiences and editing promises in spec sections 4/6 have owning tests and provider evidence.
- [ ] Old URLs, local notes, files, comments, formulas and useful views survive.
- [ ] Native contextual creation, reverse moves and higher-level contribution edits converge.
- [ ] Private records and metadata remain private throughout adoption, projection and scope changes.
- [ ] Owner setup is understandable; teammates use Notion alone; no missing gate is described as complete.

The plan does not authorize implementation or live workspace changes beyond the requested design work. Its recommended execution method is native implementation with focused review at each completed slice; the user may choose delegated execution. The first executable slice is read-only discovery and a reviewable adoption manifest, not provisioning another source set.
