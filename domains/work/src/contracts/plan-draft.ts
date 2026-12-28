/**
 * `domain packages` — Plan draft DTOs.
 *
 * @remarks
 * A plan draft is a personal, durable document that Athena and its owner edit together on the
 * planning canvas: one initiative at the root, project containers under it, task rows inside
 * those containers, engineering subtasks one level under a feature task, and dependency edges
 * between nodes of the same kind. Nothing in the document
 * exists in the workspace until a node is confirmed, and confirming writes the real id back onto
 * the node so draft and created work coexist on one canvas.
 *
 * Unlike a template, a plan is one-shot, so its fields may name actors, teams, labels, and dates.
 * The reducer in `../plan-draft.ts` enforces which fields each kind accepts and every structural
 * rule; the contract only describes the shapes.
 */
import { ActorId, OrganizationId, TeamId } from '@docket/identity-access/ids';
import { z } from 'zod';

import { CycleId, InitiativeId, LabelId, MilestoneId, TemplateId, WorkTypeVersionId } from '../ids';
import { Priority } from '../task-contract';
import { Health, Visibility } from './capability';
import { InitiativeUpdateCadence } from './initiative';
import { DateResolution } from '../planning-timeframe';
import { WorkGoal } from './work-screen';

/** The kinds a plan may place. */
export const PlanNodeKind = z
  .enum(['initiative', 'program', 'project', 'milestone', 'task'])
  .describe('What the node becomes when confirmed.');
/** Plan node kind value. */
export type PlanNodeKind = z.infer<typeof PlanNodeKind>;

/** Whether a node is still a draft or has been created for real. */
export const PlanNodeStatus = z
  .enum(['draft', 'confirmed'])
  .describe('`draft` until confirmed; `confirmed` once a real object exists for it.');
/** Plan node status value. */
export type PlanNodeStatus = z.infer<typeof PlanNodeStatus>;

/**
 * One flat field bag shared by every kind.
 *
 * @remarks
 * The reducer rejects a field the node's kind does not carry, so a task never holds a target
 * timeframe and an initiative never holds a due date. Keeping one shape rather than four keeps the
 * op union small and lets the inspector render any node through one editor.
 */
export const PlanNodeFields = z
  .object({
    title: z.string().min(1).max(500).describe('Name or title.'),
    summary: z.string().max(280).optional().describe('One-line summary.'),
    description: z.string().optional().describe('Markdown body.'),
    status: z.string().min(1).optional().describe('Status or workflow state key.'),
    priority: Priority.optional().describe('Priority (no urgent on initiatives).'),
    health: Health.optional().describe('Health verdict.'),
    visibility: Visibility.optional().describe('Access scope.'),
    updateCadence: InitiativeUpdateCadence.optional().describe('Update interval.'),
    ownerId: ActorId.nullable().optional().describe('Initiative/program owner.'),
    leadId: ActorId.nullable().optional().describe('Project lead.'),
    leadTeamId: TeamId.nullable().optional().describe('Initiative lead team.'),
    assigneeId: ActorId.nullable().optional().describe('Task assignee.'),
    delegateId: ActorId.nullable().optional().describe('Task delegate actor.'),
    teamId: TeamId.nullable().optional().describe('Owning team.'),
    cycleId: CycleId.nullable().optional().describe('Task cycle.'),
    milestoneRef: z.string().nullable().optional().describe('Draft milestone ref.'),
    milestoneId: MilestoneId.nullable().optional().describe('Existing milestone id.'),
    labelIds: z.array(LabelId).optional().describe('Labels to attach.'),
    goal: WorkGoal.nullable().optional().describe('Initiative goal.'),
    targetDate: z.iso.date().nullable().optional().describe('Target date `YYYY-MM-DD`.'),
    targetDateResolution: DateResolution.nullable().optional().describe('Broad target.'),
    startDate: z.iso.date().nullable().optional().describe('Start date `YYYY-MM-DD`.'),
    startDateResolution: DateResolution.nullable().optional().describe('Broad start.'),
    dueDate: z.iso.date().nullable().optional().describe('Task due date `YYYY-MM-DD`.'),
    estimate: z.number().int().min(0).nullable().optional().describe('Task points.'),
    estimateMinutes: z.number().int().min(0).nullable().optional().describe('Task minutes.'),
    sort: z.number().int().min(0).nullable().optional().describe('Milestone position.'),
  })
  .meta({ id: 'PlanNodeFields', description: 'Editable fields of one plan node.' });
/** Plan node fields value. */
export type PlanNodeFields = z.infer<typeof PlanNodeFields>;

/** What a check on a plan node concerns, which is also the edit that settles it. */
export const PlanCheckField = z
  .enum(['title', 'kind', 'dueDate', 'placement', 'dependencies'])
  .describe('Editing this field settles the check; kind only clear_checks settles.');
/** Plan check field value. */
export type PlanCheckField = z.infer<typeof PlanCheckField>;

/**
 * Something on a draft node the person should look at before confirming it, such as a title
 * Docket filled in or a date it could not read when it repaired an import.
 */
export const PlanNodeCheck = z
  .object({
    field: PlanCheckField,
    note: z.string().min(1).max(300).describe('Shown to the person.'),
  })
  .meta({ id: 'PlanNodeCheck', description: 'Something on a draft node to look at.' });
/** Plan node check value. */
export type PlanNodeCheck = z.infer<typeof PlanNodeCheck>;

/** One node of a plan document. */
export const PlanNode = z
  .object({
    ref: z.string().min(1).max(64).describe('A handle unique within the document.'),
    kind: PlanNodeKind,
    parentRef: z
      .string()
      .nullable()
      .describe(
        'The containing node. Null for an initiative; a task’s parent is its project, or a ' +
          'feature task when this task is an engineering subtask of it. Subtasks go one level ' +
          'deep: a task under a task carries no tasks of its own.',
      ),
    initiativeRefs: z
      .array(z.string())
      .describe(
        'Further initiative nodes in this document a project also belongs to. A project with no ' +
          'parentRef sits under the first of them.',
      ),
    initiativeIds: z
      .array(InitiativeId)
      .describe('Existing initiatives, by real id, a project also belongs to.'),
    fields: PlanNodeFields,
    templateId: TemplateId.nullable().describe('The template applied to this node, when any.'),
    workTypeVersionId: WorkTypeVersionId.optional().describe(
      'Publication applied to this node; absent on legacy and private drafts.',
    ),
    inheritedLabelIds: z
      .array(LabelId)
      .optional()
      .describe(
        'The label defaults copied by apply_template. Explicit label edits clear this snapshot.',
      ),
    status: PlanNodeStatus,
    objectId: z.string().nullable().describe('The real id once confirmed.'),
    checks: z
      .array(PlanNodeCheck)
      .max(10)
      .optional()
      .describe('What the person should look at before confirming; absent when nothing.'),
  })
  .meta({ id: 'PlanNode', description: 'One node of a plan document.' });
/** Plan node value. */
export type PlanNode = z.infer<typeof PlanNode>;

/** Relationship kinds a plan document can store. */
export const PlanEdgeKind = z.enum(['blocks', 'relates_to', 'nested_under']);
/** Plan edge kind value. */
export type PlanEdgeKind = z.infer<typeof PlanEdgeKind>;

/** A relationship edge between two plan nodes. */
export const PlanEdge = z
  .object({
    fromRef: z.string().describe('Subject/blocking/child node.'),
    toRef: z.string().describe('Object/blocked/parent node.'),
    kind: PlanEdgeKind,
  })
  .meta({ id: 'PlanEdge', description: 'A relationship between two plan nodes.' });
/** Plan edge value. */
export type PlanEdge = z.infer<typeof PlanEdge>;

/** The whole document. Nodes are kept parents-first. */
export const PlanDocument = z
  .object({ nodes: z.array(PlanNode), edges: z.array(PlanEdge) })
  .meta({ id: 'PlanDocument', description: 'A plan draft’s nodes and edges.' });
/** Plan document value. */
export type PlanDocument = z.infer<typeof PlanDocument>;

/**
 * The fields an edit may carry: every field optional, and clearable optional fields accept null.
 * Passing null deletes the field from the node; omitted fields keep their values.
 */
export const PlanNodeFieldsPatch = PlanNodeFields.extend({
  summary: z.string().max(280).nullable().optional(),
  description: z.string().nullable().optional(),
  status: z.string().min(1).nullable().optional(),
  priority: Priority.nullable().optional(),
  health: Health.nullable().optional(),
  visibility: Visibility.nullable().optional(),
  updateCadence: InitiativeUpdateCadence.nullable().optional(),
})
  .partial()
  .meta({
    id: 'PlanNodeFieldsPatch',
    description: 'Fields to set; null clears optional fields.',
  });
/** Plan node fields patch value. */
export type PlanNodeFieldsPatch = z.infer<typeof PlanNodeFieldsPatch>;

/** The node shape an `upsert_node` op carries; omitted keys keep their current values. */
export const PlanUpsertNode = z.object({
  ref: z.string().min(1).max(64),
  kind: PlanNodeKind,
  parentRef: z.string().nullable().optional(),
  initiativeRefs: z
    .array(z.string())
    .optional()
    .describe('Projects/programs: initiative refs in this document.'),
  initiativeIds: z
    .array(InitiativeId)
    .optional()
    .describe('Projects/programs: existing initiative ids.'),
  fields: PlanNodeFieldsPatch,
  templateId: TemplateId.nullable()
    .optional()
    .describe('Template attribution; use apply_template to copy fields.'),
  workTypeVersionId: WorkTypeVersionId.nullable().optional(),
});
/** Upsert payload value. */
export type PlanUpsertNode = z.infer<typeof PlanUpsertNode>;

/**
 * Replace a draft node's checks. Both Docket import repair and agents can attach checks for review.
 */
export const PlanSetChecksOpSchema = z.object({
  op: z.literal('set_checks'),
  ref: z.string(),
  checks: z.array(PlanNodeCheck).max(10),
});

/** The closed set of edits a plan document accepts. */
export const PlanOp = z
  .discriminatedUnion('op', [
    z.object({
      op: z.literal('set_title'),
      title: z.string().min(1).max(200),
    }),
    z.object({ op: z.literal('upsert_node'), node: PlanUpsertNode }),
    z.object({ op: z.literal('set_fields'), ref: z.string(), fields: PlanNodeFieldsPatch }),
    z.object({ op: z.literal('move_node'), ref: z.string(), parentRef: z.string().nullable() }),
    z.object({ op: z.literal('remove_node'), ref: z.string() }),
    z.object({
      op: z.literal('add_edge'),
      fromRef: z.string(),
      toRef: z.string(),
      kind: PlanEdgeKind.optional(),
    }),
    z.object({
      op: z.literal('remove_edge'),
      fromRef: z.string(),
      toRef: z.string(),
      kind: PlanEdgeKind.optional(),
    }),
    PlanSetChecksOpSchema,
    z.object({ op: z.literal('clear_checks'), ref: z.string() }),
    z.object({
      op: z.literal('apply_template'),
      ref: z.string(),
      workTypeVersionId: WorkTypeVersionId.optional(),
      templateId: TemplateId,
    }),
  ])
  .meta({ id: 'PlanOp', description: 'One edit to a plan document.' });
/** Plan op value. */
export type PlanOp = z.infer<typeof PlanOp>;

/** Replace a draft node's checks. */
export interface PlanSetChecksOp {
  /** The op discriminator. */
  readonly op: 'set_checks';
  /** The draft node the checks belong to. */
  readonly ref: string;
  /** The node's checks; an empty list removes them. */
  readonly checks: readonly PlanNodeCheck[];
}

/** Every op the plan reducer applies. */
export type PlanDocumentOp = PlanOp | PlanSetChecksOp;

/** A plan’s lifecycle. `committed` means every node has been confirmed. */
export const PlanDraftStatus = z.enum(['active', 'committed', 'archived']);
/** Plan draft status value. */
export type PlanDraftStatus = z.infer<typeof PlanDraftStatus>;

/** What the read hydrates for a confirmed node from its real record. */
export const PlanObjectSnapshot = z
  .object({
    name: z.string(),
    statusName: z.string().nullable(),
    health: Health.nullable(),
    href: z.string(),
    archived: z.boolean(),
  })
  .meta({ id: 'PlanObjectSnapshot', description: 'A confirmed node’s live record.' });
/** Plan object snapshot value. */
export type PlanObjectSnapshot = z.infer<typeof PlanObjectSnapshot>;

/** A plan draft as the API returns it. */
export const PlanDraftOut = z
  .object({
    id: z.string(),
    organizationId: OrganizationId,
    sessionId: z.string().nullable(),
    rootInitiativeId: InitiativeId.nullable(),
    title: z.string(),
    status: PlanDraftStatus,
    revision: z.number().int(),
    document: PlanDocument,
    objects: z
      .record(z.string(), PlanObjectSnapshot)
      .describe('Live records for confirmed nodes, keyed by ref.'),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'PlanDraftOut', description: 'A personal planning draft and its document.' });
/** Plan draft value. */
export type PlanDraftOut = z.infer<typeof PlanDraftOut>;

/** A page of plans. */
export const PlanDraftListOut = z
  .object({ items: z.array(PlanDraftOut) })
  .meta({ id: 'PlanDraftListOut', description: 'The caller’s plans.' });
/** Plan list value. */
export type PlanDraftListOut = z.infer<typeof PlanDraftListOut>;

/** Start a plan, or reopen the active one rooted on the same initiative. */
export const PlanDraftCreate = z
  .object({
    organizationId: OrganizationId.describe('The workspace the plan writes into.'),
    initiativeId: InitiativeId.optional().describe('An existing initiative to plan under.'),
    title: z.string().min(1).max(200).optional().describe('The plan title.'),
  })
  .meta({ id: 'PlanDraftCreate', description: 'Start or reopen a planning draft.' });
/** Plan create value. */
export type PlanDraftCreate = z.infer<typeof PlanDraftCreate>;

/** A batch of ops against one revision. */
export const PlanDraftPatch = z
  .object({
    revision: z.number().int().min(0).describe('The revision the ops were written against.'),
    ops: z.array(PlanOp).min(1).max(200),
  })
  .meta({ id: 'PlanDraftPatch', description: 'A batch of draft operations against one revision.' });
/** Plan patch value. */
export type PlanDraftPatch = z.infer<typeof PlanDraftPatch>;

/** The nodes to create for real. Unconfirmed ancestors are included automatically. */
export const PlanCommitBody = z
  .object({ refs: z.array(z.string()).min(1).max(200) })
  .meta({ id: 'PlanCommitBody', description: 'The draft nodes to create for real.' });
/** Plan commit body value. */
export type PlanCommitBody = z.infer<typeof PlanCommitBody>;

/** What one confirmed node became. */
export const PlanPlaced = z.object({
  ref: z.string(),
  kind: PlanNodeKind,
  id: z.string(),
  created: z.boolean().describe('False when an existing object of that name was matched.'),
});
/** Plan placed value. */
export type PlanPlaced = z.infer<typeof PlanPlaced>;

/**
 * How many records of each kind a commit created.
 *
 * @remarks
 * A subtask is counted apart from a task because the confirmation line reads them apart — "24
 * tasks" means something different when half of them hang off the other half. Matched records are
 * excluded: the line reports what the commit put into the workspace, and `placed` carries the rest.
 */
export const PlanCommitCounts = z
  .object({
    initiatives: z.number().int().describe('Initiatives created.'),
    programs: z.number().int().describe('Programs created.'),
    projects: z.number().int().describe('Projects created.'),
    milestones: z.number().int().describe('Milestones created.'),
    tasks: z.number().int().describe('Tasks created that sit directly in a project or program.'),
    subtasks: z.number().int().describe('Tasks created under another task.'),
  })
  .meta({ id: 'PlanCommitCounts', description: 'What one commit created, by kind.' });
/** Plan commit counts value. */
export type PlanCommitCounts = z.infer<typeof PlanCommitCounts>;

/** The result of confirming part of a plan. */
export const PlanCommitOut = z
  .object({
    plan: PlanDraftOut,
    placed: z.array(PlanPlaced),
    createdCounts: PlanCommitCounts,
    changeSetId: z.string().nullable(),
  })
  .meta({ id: 'PlanCommitOut', description: 'The result of confirming part of a plan.' });
/** Plan commit result value. */
export type PlanCommitOut = z.infer<typeof PlanCommitOut>;

/** One person a plan may assign work to. */
export const PlanRosterPerson = z
  .object({
    actorId: ActorId.describe('Set this as `assigneeId`, `delegateId`, `leadId`, or `ownerId`.'),
    name: z.string().describe('Display name in this workspace.'),
    kind: z.enum(['human', 'agent']).optional().describe('Actor kind.'),
    teamIds: z.array(TeamId).describe('Teams this actor belongs to.'),
  })
  .meta({ id: 'PlanRosterPerson', description: 'A person or agent a plan node may name.' });
/** Plan roster person value. */
export type PlanRosterPerson = z.infer<typeof PlanRosterPerson>;

/** One team a plan may assign work to. */
export const PlanRosterTeam = z
  .object({
    id: TeamId.describe('Set this as `teamId` on a project or task node.'),
    name: z.string().describe('What the team is called.'),
  })
  .meta({ id: 'PlanRosterTeam', description: 'A team a plan node may name.' });
/** Plan roster team value. */
export type PlanRosterTeam = z.infer<typeof PlanRosterTeam>;

/** Who a plan may assign its work to. */
export const PlanRoster = z
  .object({ people: z.array(PlanRosterPerson), teams: z.array(PlanRosterTeam) })
  .meta({ id: 'PlanRoster', description: 'The people and teams a plan may assign work to.' });
/** Plan roster value. */
export type PlanRoster = z.infer<typeof PlanRoster>;

/** Non-body field defaults carried by a template option. */
export const PlanTemplateDefaults = z
  .object({
    summary: z.string().optional(),
    status: z.string().optional(),
    state: z.string().optional(),
    priority: z.string().optional(),
    health: Health.optional(),
    updateCadence: InitiativeUpdateCadence.optional(),
    visibility: Visibility.optional(),
    labelIds: z.array(LabelId).optional(),
    estimate: z.number().int().min(0).optional(),
    estimateMinutes: z.number().int().min(0).nullable().optional(),
  })
  .meta({ id: 'PlanTemplateDefaults', description: 'Template non-body defaults.' });

/** A template a node may apply. */
export const PlanTemplateOption = z
  .object({
    id: TemplateId,
    targetType: PlanNodeKind,
    name: z.string(),
    description: z.string().nullable().describe('When to use this template.'),
    body: z.string().optional().describe('Literal Markdown body.'),
    publicationState: z.enum(['draft', 'published', 'archived']).optional(),
    workTypeVersionId: WorkTypeVersionId.nullable().optional(),
    scope: z.enum(['personal', 'team', 'organization']).optional(),
    teamId: TeamId.nullable().optional(),
    isBase: z.boolean().optional(),
    defaults: PlanTemplateDefaults.optional(),
  })
  .meta({ id: 'PlanTemplateOption', description: 'A template available to a plan node.' });
/** Plan template option value. */
export type PlanTemplateOption = z.infer<typeof PlanTemplateOption>;

/** The catalog names of Athena’s plan tools, shared by the loop, the toolbox, and the web thread. */
export const PLAN_TOOL_NAMES = {
  start: 'plan_start',
  read: 'plan_read',
  draft: 'plan_draft',
  commit: 'plan_commit',
} as const;
