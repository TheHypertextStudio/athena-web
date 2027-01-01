/** What an assistant can ask the work graph for, and the short answer it reads. */
import { z } from 'zod';

/** A kind of work the graph can be about. */
export const GraphKind = z.enum(['task', 'project', 'program', 'initiative']);
/** Graph subject kind value. */
export type GraphKind = z.infer<typeof GraphKind>;

/** The fields that can divide the graph. They match the web app's Display menu. */
const GroupKey = z.enum([
  'initiative',
  'program',
  'team',
  'lead',
  'milestone',
  'assignee',
  'status',
  'priority',
  'health',
  'taskType',
  'projectType',
]);

const Filter = z.object({
  field: z.enum([...GroupKey.options, 'project', 'blocked']),
  values: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(50)
    .describe('Names or IDs. "me" is the caller, "none" is not set. For blocked: yes or no.'),
  not: z.boolean().default(false).describe('Leave these out instead.'),
});
/** One condition on the work to show. */
export type GraphFilter = z.infer<typeof Filter>;

/** What to show. Every field is optional, and nothing here changes saved work. */
export const WorkGraphRequest = z.object({
  orgId: z
    .string()
    .min(1)
    .optional()
    .describe('Workspace ID. Leave it out to look in every workspace the caller belongs to.'),
  about: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'What to show, in the person’s words, such as "launching Curfew". Matches the name of an initiative, program, project or task. Leave it out for the whole workspace.',
    ),
  scope: z
    .object({ kind: GraphKind, id: z.string().min(1) })
    .optional()
    .describe('The same as about, when the ID is known.'),
  show: z
    .enum(['remaining', 'all'])
    .default('remaining')
    .describe('all adds completed and canceled work.'),
  groupBy: z.union([GroupKey, z.literal('none')]).optional(),
  filters: z.array(Filter).max(20).default([]),
  search: z.string().max(160).default('').describe('Only work with these words in its title.'),
  focus: z.string().max(200).optional().describe('Name or ID of a task or project to open on.'),
  level: z
    .enum(['initiatives', 'projects', 'tasks', 'details'])
    .optional()
    .describe('How far to zoom in. Leave it out to fit what there is.'),
});
/** Resolved request, with defaults filled in. */
export type WorkGraphRequest = z.infer<typeof WorkGraphRequest>;

const Subject = z.object({ kind: GraphKind, id: z.string(), title: z.string() });

/** The most of each list an answer names. The counts always cover everything. */
export const ANSWER_LIMIT = 10;

/** What the assistant reads. The graph itself goes to the card, where the model never sees it. */
export const WorkGraphAnswer = z.object({
  orgId: z.string(),
  workspace: z.string(),
  about: Subject.extend({ href: z.string() })
    .nullable()
    .describe('What the graph covers. Null for the whole workspace.'),
  otherMatches: z.array(Subject).describe('Other work that also fits the name asked for.'),
  show: z.enum(['remaining', 'all']),
  counts: z
    .object({
      remaining: z.number(),
      inProgress: z.number(),
      ready: z.number().describe('Not started, and nothing blocks it.'),
      blocked: z.number(),
      completed: z.number(),
    })
    .describe('Tasks in what was asked for.'),
  next: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: z.string(),
        project: z.string().nullable(),
        assignee: z.string().nullable(),
        dueDate: z.string().nullable(),
        blocks: z.number().describe('How many open tasks wait on it, directly or not.'),
        href: z.string(),
      }),
    )
    .describe('Tasks nothing blocks, starting with those that hold back the most.'),
  blocked: z
    .array(z.object({ id: z.string(), title: z.string(), blockedBy: z.array(z.string()) }))
    .describe('Blocked tasks and the open tasks that directly block them.'),
  projects: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      remaining: z.number(),
      completed: z.number(),
      blockedBy: z.array(z.string()).describe('Projects with open work that this one needs.'),
    }),
  ),
  projectCount: z.number().describe('All projects shown, including any not named in projects.'),
  href: z.string().describe('The same graph in Docket.'),
});
/** Work-graph answer value. */
export type WorkGraphAnswer = z.infer<typeof WorkGraphAnswer>;
