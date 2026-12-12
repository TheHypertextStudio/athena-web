/**
 * `@docket/api` — the people (human Actor) slice: DTOs and the profile loader.
 *
 * @remarks
 * Docket tracks two kinds of person in a workspace and treats them identically: a **member**
 * whose Actor carries a `user_id` (they sign in), and an **account-less person** whose Actor
 * carries `user_id = null` (a volunteer, a contractor, a colleague who never logs in). Both are
 * `actor.kind = 'human'` rows in the same table, both appear in the same roster, and both are
 * assignable to work through the same foreign keys — `task.assignee_id`, `project.lead_id`,
 * `initiative.owner_id` all target `actor.id` with no account requirement anywhere.
 *
 * This module holds the shapes and the read that the {@link file://./members.ts} router serves.
 * It lives apart from the router because the profile read joins across the work layer (tasks,
 * projects, initiatives) and would otherwise bury the membership endpoints it sits beside.
 *
 * @see {@link file://../../../../docs/engineering/specs/people.md} for the enumeration of every
 * place a person WITH an account is deliberately treated differently from one without.
 */
import { actor, db, externalActor, integration, initiative, project, role, task } from '@docket/db';
import { PEOPLE_CAPABILITIES } from '@docket/identity-access/capabilities';
import { ActorId, OrganizationId, RoleId } from '@docket/identity-access/ids';
import { Health } from '@docket/work/capability-contract';
import { InitiativeId, ProjectId, TaskId } from '@docket/work/ids';
import { InitiativeStatus } from '@docket/work/initiative-contract';
import { ProjectStatus } from '../contracts/project';
import { Priority } from '@docket/work/task-contract';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { handlesForUsers } from '../lib/identity/atproto-handles';
import { resolvePersonAlias } from '../lib/identity/person-alias';
import {
  canReadPersonContacts,
  loadPersonContacts,
  PersonContactOut,
  PersonContactsIn,
} from '../lib/identity/person-contacts';
import { NotFoundError } from '../error';

import { buildTaskViewFilter } from './task-helpers';

/** The maximum length of a person's workspace display name. */
export const PERSON_DISPLAY_NAME_MAX = 120;

/** The maximum length of a person's job title or affiliation. */
export const PERSON_DETAIL_MAX = 120;

/** An optional, clearable one-line person detail such as a title or affiliation. */
const PersonDetail = z.string().trim().max(PERSON_DETAIL_MAX).nullable().optional();

/**
 * Body for adding a person to a workspace who does not hold a Docket account.
 *
 * @remarks
 * Only a name is required and there is no account link: this is how a nonprofit records a
 * volunteer, or an agency a contractor or vendor contact, so they can be assigned work like anyone
 * else. Contact details are optional address-book entries; they are never verified, never sent to,
 * and never attach an account. A person who SHOULD sign in is invited through `POST /invitations`,
 * optionally naming this record through `personActorId` so their work stays with them.
 */
export const PersonCreate = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(PERSON_DISPLAY_NAME_MAX)
      .describe(
        "The person's name as the workspace should show it. This is the only required field — a person needs a name, not an account.",
      ),
    avatar: z
      .string()
      .nullable()
      .optional()
      .describe("URL of the person's avatar image; omit or null for the initials fallback."),
    roleId: RoleId.nullable()
      .optional()
      .describe(
        'An optional workspace role. Omitted or null creates a person without access privileges. Supplying this field requires manage permission; a non-null role must belong to this workspace.',
      ),
    title: PersonDetail.describe("The person's job title, e.g. 'Event Coordinator'."),
    affiliation: PersonDetail.describe(
      "The organization or group the person is with, e.g. 'Acme Catering'.",
    ),
    contacts: PersonContactsIn.optional().describe(
      'Optional email addresses and phone numbers. Address-book data only: Docket never sends to them.',
    ),
  })
  .meta({
    id: 'PersonCreate',
    description: 'Add a person to a workspace without a Docket account.',
  });
/** Validated person-create body. */
export type PersonCreate = z.infer<typeof PersonCreate>;

/** Body for editing a person's workspace-owned identity (name + avatar). */
export const PersonUpdate = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(PERSON_DISPLAY_NAME_MAX)
      .optional()
      .describe('Rename the person as this workspace shows them. Omit to leave unchanged.'),
    avatar: z
      .string()
      .nullable()
      .optional()
      .describe("Re-point or clear (null) the person's avatar image. Omit to leave unchanged."),
    title: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .describe(
        "The person's job title in this organization (e.g. 'Event Coordinator'), or null to clear it. Omit to leave unchanged. Workspace-owned like the display name: for someone who never signs in, this is the only record of their standing in the organization, so it is editable on the same terms as anyone else's.",
      ),
    affiliation: PersonDetail.describe(
      'The organization or group the person is with, or null to clear it. Omit to leave unchanged.',
    ),
    contacts: PersonContactsIn.optional().describe(
      "The person's complete set of email addresses and phone numbers, replacing the current set. [] clears them. Omit to leave unchanged.",
    ),
  })
  .meta({
    id: 'PersonUpdate',
    description:
      "Update a person's workspace display name, avatar, job title, affiliation, or contact details.",
  });
/** Validated person-update body. */
export type PersonUpdate = z.infer<typeof PersonUpdate>;

/** One task assigned to the person, as their profile lists it. */
const ProfileTask = z
  .object({
    id: TaskId.describe('The assigned task id.'),
    title: z.string().describe("The task's title."),
    state: z.string().describe("The task's workflow-state key."),
    priority: Priority.describe("The task's priority."),
    dueDate: z.string().nullable().describe('ISO-8601 due date, or null when undated.'),
    projectId: ProjectId.nullable().describe('The owning project id, or null.'),
  })
  .meta({ id: 'PersonProfileTask', description: 'A task assigned to a person.' });

/** One project the person leads, as their profile lists it. */
const ProfileProject = z
  .object({
    id: ProjectId.describe('The led project id.'),
    name: z.string().describe("The project's name."),
    status: ProjectStatus.describe("The project's lifecycle status."),
    health: Health.nullable().describe("The project's health verdict, or null when unreported."),
  })
  .meta({ id: 'PersonProfileProject', description: 'A project a person leads.' });

/** One initiative the person owns, as their profile lists it. */
const ProfileInitiative = z
  .object({
    id: InitiativeId.describe('The owned initiative id.'),
    name: z.string().describe("The initiative's name."),
    status: InitiativeStatus.describe("The initiative's lifecycle status."),
  })
  .meta({ id: 'PersonProfileInitiative', description: 'An initiative a person owns.' });

/**
 * A person's workspace profile: who they are, what they hold, and what they are on the hook for.
 *
 * @remarks
 * Identical in shape for every human Actor. Nothing here reports whether the person holds a
 * Docket account — the profile has no field a client could branch on to render them as a lesser
 * participant, which is the point (`docs/engineering/specs/people.md`).
 */
export const PersonProfileOut = z
  .object({
    actorId: ActorId.describe("The person's org-scoped Actor id."),
    organizationId: OrganizationId.describe('The workspace this profile belongs to.'),
    displayName: z.string().describe("The person's name as this workspace shows it."),
    avatar: z.string().nullable().describe("URL of the person's avatar image, or null."),
    title: z
      .string()
      .nullable()
      .describe("The person's job title in this organization, or null when unset."),
    affiliation: z
      .string()
      .nullable()
      .describe('The organization or group the person is with, or null when unset.'),
    contacts: z
      .array(PersonContactOut)
      .describe(
        "Recorded email addresses and phone numbers. Empty when none are recorded or the viewer cannot see contact details (guests cannot). A person's sign-in address is not included.",
      ),
    status: z
      .enum(['active', 'suspended'])
      .describe("Participation status: 'active' or 'suspended'."),
    roleId: RoleId.nullable().describe('The id of the org role the person holds, or null.'),
    roleName: z
      .string()
      .nullable()
      .describe('The display name of the org role the person holds, or null when they hold none.'),
    createdAt: z.string().describe('ISO-8601 timestamp of when the person joined the workspace.'),
    handle: z
      .string()
      .nullable()
      .optional()
      .describe(
        "The person's username: the verified handle of their linked ATProto account, or null when they have none or it no longer verifies.",
      ),
    assignedTasks: z
      .array(ProfileTask)
      .describe('Active (non-archived) tasks assigned to this person, soonest-due first.'),
    ledProjects: z.array(ProfileProject).describe('Projects this person leads, by name.'),
    linkedIdentities: z.array(
      z.object({
        id: z.string(),
        updatedAt: z.string(),
        externalActorId: z.string(),
        integrationId: z.string(),
        provider: z.string(),
        externalId: z.string(),
        displayName: z.string(),
        avatarUrl: z.string().nullable(),
        actorId: ActorId.nullable(),
        field: z.literal('identity'),
      }),
    ),
    ownedInitiatives: z.array(ProfileInitiative).describe('Initiatives this person owns, by name.'),
  })
  .meta({ id: 'PersonProfileOut', description: "A person's workspace profile." });
/** Person-profile representation value. */
export type PersonProfileOut = z.infer<typeof PersonProfileOut>;

/**
 * Load one person's full workspace profile.
 *
 * @remarks
 * Runs four org-scoped reads: the Actor (with its role name resolved by a left join), then the
 * work each of the three assignment foreign keys points at. Every read is scoped by
 * `organization_id`, so a cross-tenant actor id is indistinguishable from a missing one.
 *
 * The actor lookup is filtered to `kind = 'human'` for the same reason the roster is: agents and
 * team actors are not people and have no profile.
 *
 * @param orgId - The active organization id (from the verified actor context).
 * @param actorId - The person's Actor id.
 * @param viewerActorId - The current actor, whose task visibility gates assigned-work metadata.
 * @param capabilities - Verified workspace capabilities; identity details require management.
 * @returns the assembled {@link PersonProfileOut} payload.
 * @throws {NotFoundError} when no human Actor with that id exists in this org.
 */
export async function loadPersonProfile(
  orgId: string,
  actorId: string,
  viewerActorId: string,
  capabilities: readonly string[] = [],
): Promise<z.input<typeof PersonProfileOut>> {
  actorId = await resolvePersonAlias(orgId, actorId);
  const rows = await db
    .select({
      id: actor.id,
      organizationId: actor.organizationId,
      displayName: actor.displayName,
      avatar: actor.avatar,
      title: actor.title,
      affiliation: actor.affiliation,
      status: actor.status,
      roleId: actor.roleId,
      roleName: role.name,
      createdAt: actor.createdAt,
      userId: actor.userId,
    })
    .from(actor)
    .leftJoin(role, eq(actor.roleId, role.id))
    .where(and(eq(actor.id, actorId), eq(actor.organizationId, orgId), eq(actor.kind, 'human')))
    .limit(1);
  const person = rows[0];
  if (!person) throw new NotFoundError('Person not found');
  const taskVisibility = await buildTaskViewFilter(orgId, viewerActorId);

  const [tasks, projects, initiatives] = await Promise.all([
    db
      .select({
        id: task.id,
        teamId: task.teamId,
        title: task.title,
        state: task.state,
        priority: task.priority,
        dueDate: task.dueDate,
        projectId: task.projectId,
        programId: task.programId,
        visibility: task.visibility,
      })
      .from(task)
      .where(
        and(eq(task.organizationId, orgId), eq(task.assigneeId, actorId), isNull(task.archivedAt)),
      )
      .orderBy(asc(task.dueDate), asc(task.title)),
    db
      .select({
        id: project.id,
        name: project.name,
        status: project.status,
        health: project.health,
      })
      .from(project)
      .where(
        and(
          eq(project.organizationId, orgId),
          eq(project.leadId, actorId),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(asc(project.name)),
    db
      .select({ id: initiative.id, name: initiative.name, status: initiative.status })
      .from(initiative)
      .where(
        and(
          eq(initiative.organizationId, orgId),
          eq(initiative.ownerId, actorId),
          isNull(initiative.archivedAt),
        ),
      )
      .orderBy(asc(initiative.name)),
  ]);

  const details = await loadProfileDetails(orgId, person, capabilities);
  return {
    ...details,
    ...profileIdentity(person),
    createdAt: person.createdAt.toISOString(),
    assignedTasks: tasks.filter(taskVisibility).map((t) => ({
      id: t.id,
      title: t.title,
      state: t.state,
      priority: t.priority,
      dueDate: t.dueDate?.toISOString() ?? null,
      projectId: t.projectId,
    })),
    ledProjects: projects,
    ownedInitiatives: initiatives.map((i) => ({ id: i.id, name: i.name, status: i.status })),
  };
}

/** The identity fields of a profile, straight from the person's actor row. */
function profileIdentity(person: {
  id: string;
  organizationId: string;
  displayName: string;
  avatar: string | null;
  title: string | null;
  affiliation: string | null;
  status: 'active' | 'suspended';
  roleId: string | null;
  roleName: string | null;
  userId: string | null;
}) {
  const { id, roleName, userId: _userId, ...rest } = person;
  return { ...rest, actorId: id, roleName: roleName ?? null };
}

/** The person whose profile details are loading. */
interface ProfilePerson {
  /** Their Actor id. */
  readonly id: string;
  /** The account behind them, or null for an account-less person. */
  readonly userId: string | null;
}

/**
 * Load the profile details beyond the actor row: the username, and what the viewer may see.
 *
 * @param orgId - The active organization id.
 * @param person - The person's actor id and account.
 * @param capabilities - The viewer's verified workspace capabilities.
 * @returns Their username (verified ATProto handle, or null), linked identities, and contacts.
 */
async function loadProfileDetails(
  orgId: string,
  person: ProfilePerson,
  capabilities: readonly string[],
): Promise<Pick<PersonProfileOut, 'linkedIdentities' | 'contacts' | 'handle'>> {
  const [gated, handles] = await Promise.all([
    loadViewerGatedDetails(orgId, person.id, capabilities),
    handlesForUsers([person.userId]),
  ]);
  return { ...gated, handle: person.userId ? (handles.get(person.userId) ?? null) : null };
}

/**
 * Load the profile details that depend on who is looking.
 *
 * @remarks
 * Linked provider identities require manage; contact details require contribute, so guests see
 * neither (see `lib/identity/person-contacts.ts`).
 */
async function loadViewerGatedDetails(
  orgId: string,
  actorId: string,
  capabilities: readonly string[],
): Promise<Pick<PersonProfileOut, 'linkedIdentities' | 'contacts'>> {
  const [linkedIdentities, contacts] = await Promise.all([
    loadPersonIdentities(orgId, actorId, capabilities),
    canReadPersonContacts(capabilities)
      ? loadPersonContacts(orgId, [actorId]).then((byActor) => byActor.get(actorId) ?? [])
      : Promise.resolve([]),
  ]);
  return { linkedIdentities, contacts };
}

async function loadPersonIdentities(
  orgId: string,
  actorId: string,
  capabilities: readonly string[],
): Promise<PersonProfileOut['linkedIdentities']> {
  if (!capabilities.includes(PEOPLE_CAPABILITIES.manageIdentities)) return [];
  const linkedIdentities = await db
    .select({
      id: externalActor.id,
      updatedAt: externalActor.updatedAt,
      externalActorId: externalActor.id,
      integrationId: externalActor.integrationId,
      provider: integration.provider,
      externalId: externalActor.externalId,
      displayName: externalActor.displayName,
      avatarUrl: externalActor.avatarUrl,
      actorId: externalActor.actorId,
    })
    .from(externalActor)
    .innerJoin(integration, eq(integration.id, externalActor.integrationId))
    .where(
      and(
        eq(externalActor.organizationId, orgId),
        eq(integration.organizationId, orgId),
        eq(externalActor.actorId, actorId),
      ),
    );
  return linkedIdentities.map((identity) => ({
    ...identity,
    actorId: identity.actorId === null ? null : ActorId.parse(identity.actorId),
    updatedAt: identity.updatedAt.toISOString(),
    field: 'identity' as const,
  }));
}
