import { Health, Visibility } from '@docket/work/capability-contract';
import { InitiativeUpdateCadence } from '@docket/work/initiative-contract';
import { DateResolution } from '@docket/work/planning-timeframe';
import { WorkGoal } from '@docket/work/work-screen-contract';
import { z } from 'zod';

import { WIDGET, widgetMeta } from './apps';
import { DESCRIPTOR_HINT } from './descriptors';

/** Where a person missing from the roster comes from, so a miss is not a dead end. */
const NEW_PERSON_HINT = 'Someone not yet in the workspace can be added with `people`.';
import { listWorkFilters, WORK_ENTITIES } from './list-work';
import { orgIdParam } from './tools-shared';
import { labelsSetField } from './update-labels';
import { cycleSetField, initiativesSetField } from './update-relations';

/** Every field `update` can set, uniform across entities. */
export const updateSetFields = {
  title: z.string().min(1).optional().describe('Rename it. Sets a task title or a container name.'),
  summary: z.string().max(280).nullable().optional().describe('One-line summary, or null.'),
  description: z
    .string()
    .optional()
    .describe('The full body, as markdown. Pass an empty string to clear it.'),
  state: z
    .string()
    .optional()
    .describe(
      "A task's workflow state, by key or display name — \"in review\" resolves against each task's own team. An unknown value comes back with that team's legal states.",
    ),
  status: z.string().optional().describe('The status of a project, program, or initiative.'),
  priority: z.string().optional().describe('The priority of a task, project, or initiative.'),
  health: Health.optional().describe(
    'How a project, program, or initiative is tracking. To say why as well, use report_status.',
  ),
  visibility: Visibility.optional().describe('Access scope: public or private.'),
  updateCadence: InitiativeUpdateCadence.optional().describe('Expected update interval.'),
  goal: WorkGoal.nullable().optional().describe('Initiative goal, or null.'),
  assignee: z
    .string()
    .nullable()
    .optional()
    .describe(
      `Who becomes accountable for the task, or null to unassign. ${DESCRIPTOR_HINT} ${NEW_PERSON_HINT}`,
    ),
  delegate: z
    .string()
    .nullable()
    .optional()
    .describe(`The agent the doing is handed to, or null to take it back. ${DESCRIPTOR_HINT}`),
  lead: z
    .string()
    .nullable()
    .optional()
    .describe(`Who leads the project, or null to clear. ${DESCRIPTOR_HINT} ${NEW_PERSON_HINT}`),
  owner: z
    .string()
    .nullable()
    .optional()
    .describe(
      `Who owns the program or initiative, or null to clear. ${DESCRIPTOR_HINT} ${NEW_PERSON_HINT}`,
    ),
  project: z
    .string()
    .nullable()
    .optional()
    .describe(`The project to file the task under, or null to unfile it. ${DESCRIPTOR_HINT}`),
  milestone: z.string().nullable().optional().describe("The task's milestone, or null to clear."),
  cycle: cycleSetField,
  program: z
    .string()
    .nullable()
    .optional()
    .describe(`The program it rolls up to, or null to detach. ${DESCRIPTOR_HINT}`),
  team: z.string().optional().describe(`The team that owns it. ${DESCRIPTOR_HINT}`),
  leadTeam: z.string().nullable().optional().describe('Initiative lead team, or null.'),
  estimate: z.number().int().min(0).nullable().optional().describe('Task points, or null.'),
  estimateMinutes: z.number().int().min(0).nullable().optional().describe('Task minutes, or null.'),
  dueDate: z.iso
    .date()
    .nullable()
    .optional()
    .describe('When the task is due, as `YYYY-MM-DD`, or null to clear.'),
  startDate: z.iso
    .date()
    .nullable()
    .optional()
    .describe('Planned start day for a project or task, or null to clear.'),
  startDateResolution: DateResolution.nullable()
    .optional()
    .describe('The broad Project start resolution; send it with startDate.'),
  targetDate: z.iso
    .date()
    .nullable()
    .optional()
    .describe('The target finish for a project or initiative, or null to clear.'),
  targetDateResolution: DateResolution.nullable()
    .optional()
    .describe('The broad target resolution; send it with targetDate.'),
  labels: labelsSetField,
  initiatives: initiativesSetField,
};

/** The MCP declaration for the bulk update operation. */
export const updateToolDefinition = {
  title: 'Update work',
  description:
    'Reversibly edit up to 100 selected work items, including fields and placements. Reports unwritable rows. Use link for dependencies/relationships.\n\nReversibly change up to 100 work items using filters or scope.ids. Sets fields, placements and initiative contributions; reports unwritable rows. Use link for dependencies, related tasks, subtasks and initiative nesting.',
  inputSchema: {
    orgId: orgIdParam,
    entity: z.enum(WORK_ENTITIES).describe('What kind of work to update.'),
    scope: z
      .object({
        ids: z
          .array(z.string())
          .optional()
          .describe(
            'Specific items by id, when you already have them — from list_work or find. Names are not accepted here, because a task title is not unique; use the filters to select by name.',
          ),
        ...listWorkFilters,
      })
      .describe(
        'Which work to change. Same filters as list_work, so a query you just listed can be acted on verbatim. At least one narrowing filter (or `ids`) is required.',
      ),
    set: z
      .object(updateSetFields)
      .describe('The fields to change. Anything omitted is left alone.'),
  },
  outputSchema: {
    matched: z.number().int().describe('How many items the scope selected.'),
    listHref: z
      .string()
      .describe('The page listing this kind of work, for what the card cannot fit.'),
    changed: z.number().int().describe('How many were actually written.'),
    entity: z
      .enum(WORK_ENTITIES)
      .describe('The kind every row in `changes`/`skipped` is — the call scope, echoed back.'),
    changes: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          href: z.string().describe('Where it lives in the product app.'),
          fields: z.array(z.object({ field: z.string(), from: z.string(), to: z.string() })),
        }),
      )
      .describe(
        'What moved, per item, as before → after. Empty `fields` means it already matched.',
      ),
    skipped: z
      .array(z.object({ id: z.string(), title: z.string(), reason: z.string() }))
      .describe(
        'Items left alone, and why — `not_permitted` means the caller cannot write that one, `label_out_of_scope` means a label is limited to a team the item is not in, and `cycle_out_of_team` means the cycle belongs to another team.',
      ),
    changeSetId: z
      .string()
      .nullable()
      .describe('Pass to `undo` to take the whole call back. Null when nothing changed.'),
  },
  _meta: widgetMeta(WIDGET.changeReport),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
};
