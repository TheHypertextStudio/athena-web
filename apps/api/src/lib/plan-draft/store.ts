import { templateReferenceWriteError } from '../templates/copy-reference-errors';
/**
 * `@docket/api` — reading and editing personal plan drafts.
 *
 * @remarks
 * Every plan read or edit, whether from the `/v1/me/plans` router or from Athena's plan tools,
 * goes through here. A plan belongs to one user; nothing in this module ever returns another
 * user's row, and a missing or foreign id is a `NotFoundError` either way.
 *
 * Edits are optimistic: a patch names the revision it was written against and is refused with
 * `412 precondition_failed` when the row has moved on, which is what lets the canvas and Athena
 * edit the same document without one silently overwriting the other. The document itself is only
 * ever changed by the shared reducer in `@docket/work/plan-draft`.
 */
import { actor, db, initiative, planDraft, team, teamMember } from '@docket/db';
import type {
  PlanDocument,
  PlanDraftCreate,
  PlanDocumentOp,
  PlanRoster,
  PlanTemplateOption,
} from '@docket/work/plan-draft-contract';
import {
  EMPTY_PLAN_DOCUMENT,
  PlanOpError,
  applyPlanOps,
  planCounts,
  type PlanOpEnvironment,
} from '@docket/work/plan-draft';
import type { TemplateDraft } from '@docket/work/template-contract';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError, PreconditionFailedError, ValidationError } from '../../error';
import { seedDefaultTemplates } from '../templates/defaults';
import { visiblePlanDocument } from './visibility';
import { refreshExistingWork, withExistingWork } from './existing-work';
import { listWorkTemplates, listWorkTemplateVersions } from '../templates/service';
import { WorkTypeVersionId } from '@docket/work/ids';
export { presentPlan } from './present';

/** A stored plan. */
export type PlanDraftRow = typeof planDraft.$inferSelect;

/** The ref the root initiative node carries when a plan is rooted on an existing initiative. */
export const ROOT_REF = 'root';

/** The canvas route for a plan. */
export function planHref(row: Pick<PlanDraftRow, 'id' | 'organizationId'>): string {
  return `/orgs/${row.organizationId}/plans/${row.id}`;
}

/**
 * The owner's human actor in a workspace, or null when they are not a member.
 *
 * @remarks
 * Plans are personal, so a workspace is only ever named on one, never used to authorize a read;
 * this exists so creation can refuse a workspace the person does not belong to and so template
 * visibility can be evaluated as the actor the composer would use.
 */
export async function ownerActorInOrg(ownerUserId: string, orgId: string): Promise<string | null> {
  const rows = await db
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(eq(actor.userId, ownerUserId), eq(actor.organizationId, orgId), eq(actor.kind, 'human')),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

/** Load a plan the caller owns, or 404. */
export async function loadOwnedPlan(ownerUserId: string, id: string): Promise<PlanDraftRow> {
  const rows = await db
    .select()
    .from(planDraft)
    .where(and(eq(planDraft.id, id), eq(planDraft.ownerUserId, ownerUserId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Plan not found');
  return row;
}

/** The caller's plans that are not archived, newest first. */
export async function listOwnedPlans(ownerUserId: string): Promise<PlanDraftRow[]> {
  return db
    .select()
    .from(planDraft)
    .where(and(eq(planDraft.ownerUserId, ownerUserId), isNull(planDraft.archivedAt)))
    .orderBy(desc(planDraft.updatedAt));
}

/** What creating a plan needs beyond the request body. */
export interface CreatePlanInput extends PlanDraftCreate {
  /** The Athena session that opened the plan, when one did. */
  readonly sessionId?: string | null | undefined;
}

/**
 * Start a plan, or reopen the caller's active plan rooted on the same initiative.
 *
 * @throws {NotFoundError} When the caller is not a member of the workspace, or the initiative is
 *   not in it.
 */
export async function createOrReopenPlan(
  ownerUserId: string,
  input: CreatePlanInput,
): Promise<PlanDraftRow> {
  const actorId = await ownerActorInOrg(ownerUserId, input.organizationId);
  if (actorId === null) throw new NotFoundError('Workspace not found');

  const root = input.initiativeId === undefined ? null : await loadRootInitiative(input);
  if (root) {
    const existing = await activePlanForRoot(ownerUserId, root.id);
    if (existing) return refreshExistingWork(existing);
  }

  const values = newPlanValues(ownerUserId, input, root);
  const document = root
    ? await withExistingWork(ownerUserId, input.organizationId, root.id, rootedDocument(root))
    : EMPTY_PLAN_DOCUMENT;
  const inserted = await db
    .insert(planDraft)
    .values({ ...values, document })
    .returning()
    .catch(templateReferenceWriteError);
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('plan insert returned no row');
  return row;
}

/** The row a fresh plan starts as. */
function newPlanValues(
  ownerUserId: string,
  input: CreatePlanInput,
  root: { id: string; name: string } | null,
): Omit<typeof planDraft.$inferInsert, 'document'> {
  return {
    ownerUserId,
    organizationId: input.organizationId,
    sessionId: input.sessionId ?? null,
    rootInitiativeId: root?.id ?? null,
    title: input.title ?? root?.name ?? 'New plan',
  };
}

/** The caller's open plan rooted on an initiative, when one exists. */
async function activePlanForRoot(
  ownerUserId: string,
  initiativeId: string,
): Promise<PlanDraftRow | undefined> {
  const rows = await db
    .select()
    .from(planDraft)
    .where(
      and(
        eq(planDraft.ownerUserId, ownerUserId),
        eq(planDraft.rootInitiativeId, initiativeId),
        eq(planDraft.status, 'active'),
      ),
    )
    .limit(1);
  return rows[0];
}

/** A document whose only node is the real initiative the plan is rooted on. */
function rootedDocument(root: { id: string; name: string }): PlanDocument {
  return {
    nodes: [
      {
        ref: ROOT_REF,
        kind: 'initiative',
        parentRef: null,
        initiativeRefs: [],
        initiativeIds: [],
        fields: { title: root.name },
        templateId: null,
        status: 'confirmed',
        objectId: root.id,
      },
    ],
    edges: [],
  };
}

async function loadRootInitiative(input: CreatePlanInput): Promise<{ id: string; name: string }> {
  const rows = await db
    .select({ id: initiative.id, name: initiative.name })
    .from(initiative)
    .where(
      and(
        eq(initiative.id, input.initiativeId ?? ''),
        eq(initiative.organizationId, input.organizationId),
        isNull(initiative.archivedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Initiative not found');
  return row;
}

/** The newest active plan a conversation is shaping, if any, for the session's system prompt. */
export async function activePlanForSession(sessionId: string): Promise<PlanDraftRow | null> {
  const rows = await db
    .select()
    .from(planDraft)
    .where(and(eq(planDraft.sessionId, sessionId), eq(planDraft.status, 'active')))
    .orderBy(desc(planDraft.updatedAt))
    .limit(1);
  const row = rows[0];
  return row ? { ...row, document: await visiblePlanDocument(row) } : null;
}

/** Attach the hosting Athena session to a plan that has none yet. */
export async function attachPlanSession(
  row: PlanDraftRow,
  sessionId: string,
): Promise<PlanDraftRow> {
  if (row.sessionId !== null) return row;
  const updated = await db
    .update(planDraft)
    .set({ sessionId })
    .where(eq(planDraft.id, row.id))
    .returning()
    .catch(templateReferenceWriteError);
  return updated[0] ?? row;
}

/** The template payloads the plan's owner may apply in its workspace. */
export async function planTemplateEnvironment(
  row: Pick<PlanDraftRow, 'ownerUserId' | 'organizationId'>,
  ops: readonly PlanDocumentOp[] = [],
): Promise<PlanOpEnvironment> {
  const actorId = await ownerActorInOrg(row.ownerUserId, row.organizationId);
  if (actorId === null) return { templatePayload: () => undefined };
  const actorContext = { orgId: row.organizationId, actorId };
  const rows = await listWorkTemplates(actorContext, { includeDrafts: 'true' });
  const historical = new Set<string>(
    ops.flatMap((op) =>
      op.op === 'apply_template' && op.workTypeVersionId ? [op.templateId] : [],
    ),
  );
  const payloads = new Map<string, TemplateDraft>();
  const versions = new Map<string, WorkTypeVersionId>();
  await Promise.all(
    rows.map(async (entry) => {
      payloads.set(entry.id, entry.payload);
      if (!entry.latestPublishedVersionId) return;
      versions.set(entry.id, WorkTypeVersionId.parse(entry.latestPublishedVersionId));
      if (!historical.has(entry.id)) return;
      for (const version of await listWorkTemplateVersions(actorContext, entry.id)) {
        const key = `${entry.id}:${version.id}`;
        payloads.set(key, version.definition.payload);
        versions.set(key, WorkTypeVersionId.parse(version.id));
      }
    }),
  );
  const keyFor = (id: string, versionId?: string): string =>
    versionId ? `${id}:${versionId}` : id;
  return {
    templatePayload: (id, versionId) => payloads.get(keyFor(id, versionId)),
    templateVersionId: (id, versionId) => versions.get(keyFor(id, versionId)),
  };
}

function templateDefaultsOf(payload: TemplateDraft) {
  const source = payload as Readonly<Record<string, unknown>>;
  const out: Record<string, unknown> = {};
  for (const key of [
    'summary',
    'status',
    'state',
    'priority',
    'health',
    'updateCadence',
    'visibility',
    'labelIds',
    'estimate',
    'estimateMinutes',
  ]) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The templates Athena and the inspector may offer, seeding the workspace defaults first. */
export async function listPlanTemplates(
  row: Pick<PlanDraftRow, 'ownerUserId' | 'organizationId'>,
): Promise<PlanTemplateOption[]> {
  const actorId = await ownerActorInOrg(row.ownerUserId, row.organizationId);
  if (actorId === null) return [];
  await seedDefaultTemplates(row.organizationId, actorId);
  const rows = await listWorkTemplates(
    { orgId: row.organizationId, actorId },
    { includeDrafts: 'true' },
  );
  return rows.map((entry) => {
    const defaults = templateDefaultsOf(entry.payload);
    return {
      id: entry.id,
      targetType: entry.targetType,
      name: entry.name,
      description: entry.description,
      ...(entry.payload.description === undefined ? {} : { body: entry.payload.description }),
      publicationState: entry.publicationState,
      workTypeVersionId: entry.latestPublishedVersionId ?? null,
      scope: entry.scope,
      teamId: entry.teamId,
      isBase: entry.isBase,
      ...(defaults ? { defaults } : {}),
    };
  }) as PlanTemplateOption[];
}

/**
 * Who the plan may assign or delegate its work to: active humans and agents, plus live teams.
 *
 * @param row - The plan, for its workspace.
 * @returns people/agents with their `kind` and `teamIds`, and live teams, both sorted by name.
 */
export async function listPlanRoster(
  row: Pick<PlanDraftRow, 'organizationId'>,
): Promise<PlanRoster> {
  const orgId = row.organizationId;
  const [people, teams, memberships] = await Promise.all([
    db
      .select({ actorId: actor.id, name: actor.displayName, kind: actor.kind })
      .from(actor)
      .where(
        and(
          eq(actor.organizationId, orgId),
          inArray(actor.kind, ['human', 'agent']),
          eq(actor.status, 'active'),
          isNull(actor.archivedAt),
        ),
      )
      .orderBy(asc(actor.displayName)),
    db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(and(eq(team.organizationId, orgId), isNull(team.archivedAt)))
      .orderBy(asc(team.name)),
    db
      .select({ actorId: teamMember.actorId, teamId: teamMember.teamId })
      .from(teamMember)
      .where(eq(teamMember.organizationId, orgId)),
  ]);
  const live = new Set(teams.map((entry) => entry.id));
  const teamIdsByActor = new Map<string, string[]>();
  for (const membership of memberships) {
    if (!live.has(membership.teamId)) continue;
    const list = teamIdsByActor.get(membership.actorId) ?? [];
    list.push(membership.teamId);
    teamIdsByActor.set(membership.actorId, list);
  }
  return {
    people: people.map((person) => ({
      actorId: person.actorId,
      name: person.name,
      kind: person.kind === 'agent' ? 'agent' : 'human',
      teamIds: teamIdsByActor.get(person.actorId) ?? [],
    })),
    teams,
  } as PlanRoster;
}

/**
 * Translate a reducer rejection into the API's field-error shape.
 *
 * @remarks
 * A rejection that names what would fit — the nodes a parent may be, the initiatives a project
 * may join — travels as the field's allowed values, which is the part of an error an agent sees.
 */
function rejectionToValidation(error: PlanOpError): ValidationError {
  const path = error.path.split('.');
  if (error.options.length === 0) return new ValidationError([{ message: error.reason, path }]);
  return new ValidationError(
    new z.ZodError([
      {
        code: 'invalid_value',
        values: [...error.options],
        path,
        message: error.reason,
        input: null,
      },
    ]),
  );
}

/**
 * A batch of ops against one revision: a validated `PlanDraftPatch` from a route or tool, or one
 * of Docket's own writes, such as the chat import, which may also carry `set_checks`.
 */
export interface PlanOpsPatch {
  /** The revision the ops were written against. */
  readonly revision: number;
  /** The ops, applied in order. */
  readonly ops: readonly PlanDocumentOp[];
}

/**
 * Apply a batch of ops against the revision they were written for.
 *
 * @throws {PreconditionFailedError} When the plan's revision has moved on.
 * @throws {ValidationError} When the reducer rejects an op; the failing path is named.
 * @throws {NotFoundError} When the plan is missing, archived, or not the caller's.
 */
export async function patchPlan(
  ownerUserId: string,
  id: string,
  patch: PlanOpsPatch,
): Promise<PlanDraftRow> {
  const current = await loadOwnedPlan(ownerUserId, id);
  if (current.status === 'archived') throw new NotFoundError('Plan not found');
  const env = await planTemplateEnvironment(current, patch.ops);
  return db.transaction(async (tx) => {
    const locked = await tx
      .select()
      .from(planDraft)
      .where(eq(planDraft.id, id))
      .for('update')
      .limit(1);
    const row = locked[0];
    if (!row) throw new NotFoundError('Plan not found');
    if (row.revision !== patch.revision) {
      throw new PreconditionFailedError('The plan changed since that revision.');
    }
    let document: PlanDocument;
    try {
      document = applyPlanOps(row.document, patch.ops, env);
    } catch (error) {
      if (error instanceof PlanOpError) throw rejectionToValidation(error);
      throw error;
    }
    const title = patch.ops.reduce(
      (value, op) => (op.op === 'set_title' ? op.title : value),
      row.title,
    );
    const nextDraftCount = planCounts(document).draft;
    const status =
      nextDraftCount === 0 && planCounts(row.document).draft > 0 ? 'committed' : row.status;
    const updated = await tx
      .update(planDraft)
      .set({ document, title, status, revision: row.revision + 1 })
      .where(eq(planDraft.id, id))
      .returning()
      .catch(templateReferenceWriteError);
    const next = updated[0];
    /* v8 ignore next -- @preserve defensive: update always returns a row */
    if (!next) throw new Error('plan update returned no row');
    return next;
  });
}

/** Archive a plan without creating anything. Idempotent. */
export async function archivePlan(ownerUserId: string, id: string): Promise<PlanDraftRow> {
  const current = await loadOwnedPlan(ownerUserId, id);
  if (current.status === 'archived') return current;
  const updated = await db
    .update(planDraft)
    .set({ status: 'archived', archivedAt: new Date() })
    .where(eq(planDraft.id, id))
    .returning()
    .catch(templateReferenceWriteError);
  return updated[0] ?? current;
}
