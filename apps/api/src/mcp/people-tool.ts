/**
 * `@docket/api` — the `people` tool: find, add, and update the people a workspace tracks.
 *
 * @remarks
 * Every assignee, lead, and owner descriptor resolves against the workspace roster, and before this
 * tool existed an agent had no way to put someone on it: "assign the catering order to Dana from
 * Acme" failed whenever Dana was not yet a person in Docket. People here need no account, receive
 * no invitation, and are assignable the moment they exist (`docs/engineering/specs/people.md`).
 *
 * `add` refuses to guess. When the name, an email, or a phone number already belongs to someone,
 * it returns those people and creates nothing unless the caller passes `confirmNew`, so a misspelled
 * or repeated name does not quietly fork one human into two records. Merging records stays a manager
 * decision made in the product app; this tool only reports the overlap.
 *
 * Writes go through the same services as `POST /members` and `PATCH /members/:id/profile`, with the
 * same authority: adding requires contribute, editing requires manage.
 */
import { canActor } from '@docket/authz';
import { actor, db } from '@docket/db';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { ValidationError } from '../error';
import { createWorkspacePerson } from '../lib/identity/create-person';
import {
  findContactMatches,
  loadPersonContacts,
  type PersonContactIn,
  type PersonContactMatch,
  type PersonContactOut,
} from '../lib/identity/person-contacts';
import { updateWorkspacePerson } from '../lib/identity/update-person';
import { enqueueSearchUpsert } from '../search/write-through';
import type { McpActor, McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { resolveDescriptor } from './descriptors';
import { webUrl } from './entity-href';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { orgIdParam } from './tools-shared';

/** What the tool can do. */
export const PEOPLE_ACTIONS = ['find', 'add', 'update'] as const;

/** How many people one `find` returns. */
const FIND_LIMIT = 25;

/** Contact lists as the tool takes them; short descriptions because schemas ship every turn. */
const Emails = z.array(z.string().min(3).max(254)).max(5);
const Phones = z.array(z.string().min(3).max(40)).max(5);
const Detail = z.string().max(120).nullable().optional();

/** The `people` input. */
export const peopleInputSchema = {
  orgId: orgIdParam,
  action: z.enum(PEOPLE_ACTIONS),
  query: z
    .string()
    .optional()
    .describe(
      'For find: part of a name, title, affiliation, email, or phone. Omit to list everyone.',
    ),
  person: z.string().optional().describe('For update: the person, by name or id.'),
  name: z.string().min(1).max(120).optional().describe('For add (required) and update.'),
  title: Detail.describe("Job title, e.g. 'Event Coordinator'. null clears on update."),
  affiliation: Detail.describe("Who they are with, e.g. 'Acme Catering'. null clears on update."),
  emails: Emails.optional().describe('Email addresses. On update, replaces the current set.'),
  phones: Phones.optional().describe('Phone numbers. On update, replaces the current set.'),
  confirmNew: z
    .boolean()
    .optional()
    .describe(
      'For add: create even though someone with this name, email, or phone exists. Ask the person first.',
    ),
};

/** Parsed `people` input. */
type PeopleInput = z.infer<z.ZodObject<typeof peopleInputSchema>>;

/** One person as the tool reports them. */
const PersonRow = z.object({
  id: z.string().describe('Use as assignee, lead, or owner.'),
  name: z.string(),
  title: z.string().nullable(),
  affiliation: z.string().nullable(),
  hasAccount: z
    .boolean()
    .describe('Whether they sign in to Docket. Either way they can be assigned.'),
  emails: z.array(z.string()).describe('Empty when none are recorded or you cannot see them.'),
  phones: z.array(z.string()),
  href: z.string().describe('Their profile in the product app.'),
});
type PersonRow = z.infer<typeof PersonRow>;

/** The `people` output. */
export const peopleOutputSchema = {
  people: z
    .array(PersonRow)
    .describe('find: the matches. add/update: the person written. Empty when add stopped.'),
  created: z.boolean().describe('Whether add created a person.'),
  possibleMatches: z
    .array(PersonRow)
    .describe(
      'add without confirmNew: existing people sharing the name, an email, or a phone. Assign one of them, or confirm a new person with the person you are helping.',
    ),
};

/** The MCP declaration for the `people` tool. */
export const peopleToolDefinition = {
  title: 'Find and add people',
  description:
    'Find, add, or update people in a workspace, with or without a Docket account. Use add when an assignee, lead, or owner is not found; nobody is invited or notified. add stops and returns possibleMatches when the name, an email, or a phone already exists. Not reversible with undo.',
  inputSchema: peopleInputSchema,
  outputSchema: peopleOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

/** A human actor row as the tool reads it. */
interface PersonRecord {
  readonly id: string;
  readonly displayName: string;
  readonly title: string | null;
  readonly affiliation: string | null;
  readonly userId: string | null;
}

/** Everything one call needs about who is asking. */
interface Caller {
  readonly actor: McpActor;
  readonly orgId: string;
  /** Whether the caller may see contact details. */
  readonly seesContacts: boolean;
}

/** Load active human people in a workspace, optionally restricted to some ids. */
async function loadPeople(orgId: string, ids?: readonly string[]): Promise<PersonRecord[]> {
  const rows = await db
    .select({
      id: actor.id,
      displayName: actor.displayName,
      title: actor.title,
      affiliation: actor.affiliation,
      userId: actor.userId,
    })
    .from(actor)
    .where(
      and(
        eq(actor.organizationId, orgId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .orderBy(asc(actor.displayName), asc(actor.id));
  return ids === undefined ? rows : rows.filter((row) => ids.includes(row.id));
}

/** Render people as tool rows, with contact details only for callers allowed to see them. */
async function toRows(caller: Caller, people: readonly PersonRecord[]): Promise<PersonRow[]> {
  const contacts = caller.seesContacts
    ? await loadPersonContacts(
        caller.orgId,
        people.map((p) => p.id),
      )
    : new Map<string, PersonContactOut[]>();
  return people.map((person) => {
    const own = contacts.get(person.id) ?? [];
    return {
      id: person.id,
      name: person.displayName,
      title: person.title,
      affiliation: person.affiliation,
      hasAccount: person.userId !== null,
      emails: own.filter((c) => c.kind === 'email').map((c) => c.value),
      phones: own.filter((c) => c.kind === 'phone').map((c) => c.value),
      href: webUrl(`/orgs/${caller.orgId}/people/${person.id}`),
    };
  });
}

/** Turn the tool's email and phone lists into contact details. */
function contactsFrom(input: Pick<PeopleInput, 'emails' | 'phones'>): PersonContactIn[] {
  return [
    ...(input.emails ?? []).map((value) => ({ kind: 'email' as const, value })),
    ...(input.phones ?? []).map((value) => ({ kind: 'phone' as const, value })),
  ];
}

/** Whether a person matches a free-text query on any field the caller can see. */
function matchesQuery(row: PersonRow, needle: string): boolean {
  const digits = needle.replace(/\D/g, '');
  const haystack = [row.name, row.title, row.affiliation, ...row.emails]
    .filter((value): value is string => value !== null)
    .map((value) => value.toLowerCase());
  if (haystack.some((value) => value.includes(needle))) return true;
  return (
    digits.length >= 4 && row.phones.some((phone) => phone.replace(/\D/g, '').includes(digits))
  );
}

/** `find`: everyone whose name, title, affiliation, or visible contact detail matches. */
async function findAction(caller: Caller, input: PeopleInput): Promise<CallToolResult> {
  const rows = await toRows(caller, await loadPeople(caller.orgId));
  const needle = input.query?.trim().toLowerCase() ?? '';
  const matched = needle.length === 0 ? rows : rows.filter((row) => matchesQuery(row, needle));
  return jsonResult({ people: matched.slice(0, FIND_LIMIT), created: false, possibleMatches: [] });
}

/** Existing people sharing the requested name, or any requested email or phone. */
async function existingMatches(caller: Caller, input: PeopleInput, name: string) {
  const wanted = name.trim().toLowerCase();
  const sameName = (await loadPeople(caller.orgId)).filter(
    (person) => person.displayName.trim().toLowerCase() === wanted,
  );
  const shared: PersonContactMatch[] = await findContactMatches(caller.orgId, {
    emails: input.emails ?? [],
    phones: input.phones ?? [],
  });
  const ids = [...new Set([...sameName.map((p) => p.id), ...shared.map((m) => m.actorId)])];
  return ids.length === 0 ? [] : toRows(caller, await loadPeople(caller.orgId, ids));
}

/** `add`: create a person unless the name or a contact detail already belongs to someone. */
async function addAction(caller: Caller, input: PeopleInput): Promise<CallToolResult> {
  const name = requireField(input.name, 'name', 'add needs the person’s name.');
  await authorize(caller.actor, 'contribute', {
    kind: 'organization',
    id: caller.orgId,
    orgId: caller.orgId,
  });
  if (input.confirmNew !== true) {
    const possibleMatches = await existingMatches(caller, input, name);
    if (possibleMatches.length > 0) {
      return jsonResult({ people: [], created: false, possibleMatches });
    }
  }
  const person = await db.transaction((tx) =>
    createWorkspacePerson(tx, {
      orgId: caller.orgId,
      displayName: name,
      title: input.title ?? null,
      affiliation: input.affiliation ?? null,
      contacts: contactsFrom(input),
    }),
  );
  await enqueueSearchUpsert(caller.orgId, 'actor', person.id);
  return jsonResult({
    people: await toRows(caller, [person]),
    created: true,
    possibleMatches: [],
  });
}

/** `update`: change a person's name, title, affiliation, or contact details. */
async function updateAction(caller: Caller, input: PeopleInput): Promise<CallToolResult> {
  const descriptor = requireField(input.person, 'person', 'update needs the person to change.');
  await authorize(caller.actor, 'manage', {
    kind: 'organization',
    id: caller.orgId,
    orgId: caller.orgId,
  });
  const id = await resolveDescriptor(caller.orgId, 'actor', descriptor, 'person');
  const [target] = await loadPeople(caller.orgId, [id]);
  if (!target) {
    throw new ValidationError(
      new z.ZodError([
        {
          code: 'custom',
          path: ['person'],
          message: 'Only a person can be updated.',
          input: descriptor,
        },
      ]),
    );
  }
  const replacesContacts = input.emails !== undefined || input.phones !== undefined;
  await updateWorkspacePerson(caller.orgId, id, {
    ...(input.name !== undefined ? { displayName: input.name } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.affiliation !== undefined ? { affiliation: input.affiliation } : {}),
    ...(replacesContacts ? { contacts: contactsFrom(input) } : {}),
  });
  return jsonResult({
    people: await toRows(caller, await loadPeople(caller.orgId, [id])),
    created: false,
    possibleMatches: [],
  });
}

/** Return a required field or raise the ordinary field error naming it. */
function requireField(value: string | undefined, field: string, message: string): string {
  if (value !== undefined && value.trim().length > 0) return value;
  throw new ValidationError(
    new z.ZodError([{ code: 'custom', path: [field], message, input: value }]),
  );
}

/** Each action's implementation. */
const ACTIONS: Record<
  (typeof PEOPLE_ACTIONS)[number],
  (caller: Caller, input: PeopleInput) => Promise<CallToolResult>
> = { find: findAction, add: addAction, update: updateAction };

/** Run one `people` call: scope, resolve the caller, and dispatch. */
async function runPeople(ctx: McpContext, input: PeopleInput): Promise<CallToolResult> {
  const scope = input.action === 'find' ? 'work:read' : 'work:write';
  const mcpActor = await scopedActor(ctx, input.orgId, scope);
  // Contact details follow the REST rule: workspace contributors see them, guests do not.
  const contributor = await canActor(
    mcpActor.actorId,
    'contribute',
    {
      kind: 'organization',
      id: input.orgId,
      orgId: input.orgId,
    },
    db,
  );
  return ACTIONS[input.action](
    { actor: mcpActor, orgId: input.orgId, seesContacts: contributor.allow },
    input,
  );
}

/** Register `people` on `server`. */
export function registerPeopleTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool('people', peopleToolDefinition, (input: PeopleInput) =>
    runTool(() => runPeople(ctx, input)),
  );
}
