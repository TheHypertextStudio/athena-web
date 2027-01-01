import { requireOrdinaryProposal } from './template-proposal-reference';
/**
 * `@docket/api` — the ghost projection: pending proposals as reviewable data.
 *
 * @remarks
 * The UI contract behind the ghost system: still-`proposed` actions are grouped by
 * `proposalGroupId` (one batch per assistant turn) and each member's stored
 * `toolCall` is projected into a surface-shaped ghost — a proposal that resolves to exactly one
 * task becomes a translucent, editable task row in the workspace views; anything without a spatial
 * home, such as a multi-node `organize` plan, falls back to the session proposal card
 * (`ghost: null`). Editing a ghost
 * PATCHes the stored `toolCall.input` (only while `proposed`); approval executes
 * exactly what is stored.
 */
import { actor, db, sessionActivity } from '@docket/db';
import type {
  GhostTaskOut,
  ProposalGroupOut,
  ProposalItemOut,
} from '@docket/athena/agent-contract';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import { DOCKET_CONNECTION } from './docket-connection';
import { ConflictError, NotFoundError } from '../error';
import { deriveCaptureTitle } from '../lib/capture-title';
import { seekAfterId } from '../lib/list-cursor';
import type { ActivityRow } from '../routes/agent-session-helpers';

export { approvalOutcome } from './approval-outcome';

/** Load the newest still-proposed action in stable activity order. */
export async function latestProposedAction(
  sessionId: string,
): Promise<typeof sessionActivity.$inferSelect> {
  const rows = await db
    .select()
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
      ),
    )
    .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
    .limit(1);
  if (!rows[0]) throw new ConflictError('No proposed action awaiting approval', 'already_answered');
  return rows[0];
}

/** Return the workspace declared by a stored proposal tool input, when it has one. */
export function proposalInputOrganizationId(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = (input as Record<string, unknown>)['orgId'];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Return the current authoritative workspace of a stored proposal.
 *
 * @remarks
 * The stored tool call's own `orgId` wins when present — an explicit target is never silently
 * overridden by the caller's fallback. Most tool inputs (for example the mock model's
 * `update_task`) name no workspace at all, so a missing `orgId` falls back to the caller-supplied
 * workspace (the session's own `contextOrganizationId`) rather than treating "no `orgId`" as "no
 * workspace whatsoever." Only when neither the input nor the fallback names one does approval
 * refuse to guess.
 */
export function proposalOrganizationId(row: ActivityRow, fallbackOrganizationId: string): string {
  const call = row.body.action?.toolCall;
  if (!call) {
    if (row.organizationId) return row.organizationId;
    if (fallbackOrganizationId) return fallbackOrganizationId;
    throw new ConflictError('Proposal does not declare a workspace target');
  }
  const organizationId = proposalInputOrganizationId(call.input);
  if (organizationId) return organizationId;
  if (fallbackOrganizationId) return fallbackOrganizationId;
  throw new ConflictError('Proposal does not declare a workspace target');
}

/** Every id in Docket is a 26-char Crockford-base32 ULID. */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Read a proposed reference, keeping only what the workspace can actually resolve.
 *
 * @remarks
 * The write tools accept names wherever they accept ids, so a proposal may carry "Platform
 * Migration" where the ghost's contract wants a project id. A ghost renders inside the workspace
 * views, which look up by id — so a name is dropped rather than passed through, and the ghost shows
 * the field as unset instead of pointing at nothing. The name still reaches the reviewer in the
 * proposal `summary` and the editable `input`.
 *
 * @param value - The proposed reference.
 * @returns the id, or null when it was a name or absent.
 */
function ghostRef(value: unknown): string | null {
  return typeof value === 'string' && ULID.test(value) ? value : null;
}

/** Read a proposed date, which is a plain `YYYY-MM-DD` on every tool that takes one. */
function ghostDate(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The one text a capture proposal previews.
 *
 * @remarks
 * `capture.text` also takes a list. A one-item list still has the single spatial home a ghost
 * needs; anything longer falls back to the session card, like a multi-node plan.
 *
 * @param raw - The stored `text` argument.
 * @returns the single text, or null when there is not exactly one.
 */
function soleCaptureText(raw: unknown): string | null {
  const list: readonly unknown[] | null = Array.isArray(raw) ? (raw as readonly unknown[]) : null;
  const text: unknown = list ? (list.length === 1 ? list[0] : null) : raw;
  return typeof text === 'string' && text.trim().length > 0 ? text : null;
}

/**
 * Project one stored tool call into its workspace ghost, when it has one.
 *
 * @remarks
 * A ghost is a translucent, editable task row rendered in place, so only proposals that resolve to
 * exactly one task get one. `capture` always does; `organize` does when its plan happens to be a
 * single task, which is the common shape for "add a task from what we discussed". A multi-node
 * plan has no single spatial home and falls back to the session proposal card — the tree ghost is
 * a separate surface, not something to fake by picking the first item.
 *
 * @param tool - The proposed tool.
 * @param input - Its stored, still-editable input.
 * @returns the ghost, or null when the proposal has no spatial home.
 */
function projectGhost(
  tool: string,
  input: Record<string, unknown>,
): z.input<typeof GhostTaskOut> | null {
  if (tool === 'capture') {
    const text = soleCaptureText(input['text']);
    if (!text) return null;
    // The same derivation `capture` itself uses, so the preview and the write agree on the title.
    return { title: deriveCaptureTitle(text), teamId: null, projectId: null, dueDate: null };
  }

  if (tool !== 'organize') return null;
  const items = input['items'];
  if (!Array.isArray(items) || items.length !== 1) return null;
  const only: unknown = items[0];
  if (typeof only !== 'object' || only === null) return null;
  const item = only as Record<string, unknown>;
  if (item['kind'] !== 'task') return null;
  const title = typeof item['title'] === 'string' ? item['title'] : '';
  if (!title) return null;
  return {
    title,
    teamId: ghostRef(item['team']),
    projectId: ghostRef(item['project']),
    dueDate: ghostDate(item['dueDate']),
  };
}

/** Project one proposed action row into its {@link ProposalItemOut}. */
function toProposalItem(row: ActivityRow): z.input<typeof ProposalItemOut> | null {
  const action = row.body.action;
  const call = action?.toolCall;
  if (!action || !call || !row.proposalGroupId) return null;
  const input =
    call.input && typeof call.input === 'object' && !Array.isArray(call.input)
      ? (call.input as Record<string, unknown>)
      : {};
  return {
    activityId: row.id,
    sessionId: row.sessionId,
    proposalGroupId: row.proposalGroupId,
    tool: call.tool,
    connection: call.connection === DOCKET_CONNECTION ? null : call.connection,
    summary: action.summary,
    input,
    mode: action.mode ?? 'proposal',
    ghost: projectGhost(call.tool, input),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * List a session's pending proposal groups, oldest-first, ghost-projected.
 *
 * @param sessionId - The owning session.
 * @param pagination - The opaque group cursor and requested page size.
 */
export async function listProposalGroups(
  sessionId: string,
  pagination: { readonly cursor?: string | undefined; readonly limit: number } = { limit: 50 },
): Promise<z.input<typeof ProposalGroupOut>[]> {
  const groupRows = await db
    .selectDistinct({ proposalGroupId: sessionActivity.proposalGroupId })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
        isNotNull(sessionActivity.proposalGroupId),
        seekAfterId(sessionActivity.proposalGroupId, pagination.cursor, 'asc'),
      ),
    )
    .orderBy(asc(sessionActivity.proposalGroupId))
    .limit(pagination.limit + 1);
  const groupIds = groupRows.flatMap(({ proposalGroupId }) =>
    proposalGroupId ? [proposalGroupId] : [],
  );
  if (groupIds.length === 0) return [];

  const rows = await db
    .select()
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
        inArray(sessionActivity.proposalGroupId, groupIds),
      ),
    )
    .orderBy(
      asc(sessionActivity.proposalGroupId),
      asc(sessionActivity.createdAt),
      asc(sessionActivity.id),
    );

  return groupProposalRows(rows);
}

/**
 * Fold ordered proposed-action rows into ghost-projected groups.
 *
 * @remarks
 * Groups are keyed by session as well as group id, so a batch read across several sessions can
 * never merge two sessions' turns. Rows must arrive in group order and, within a group, oldest
 * first; the output keeps the first-seen group order.
 *
 * @param rows - Still-`proposed` action rows, already ordered.
 * @returns one group per `(sessionId, proposalGroupId)`, members oldest-first.
 */
function groupProposalRows(rows: readonly ActivityRow[]): z.input<typeof ProposalGroupOut>[] {
  const groups = new Map<string, z.input<typeof ProposalGroupOut>>();
  for (const row of rows) {
    const item = toProposalItem(row);
    if (!item) continue;
    const key = `${item.sessionId}\u0000${item.proposalGroupId}`;
    const existing = groups.get(key);
    if (existing) {
      groups.set(key, { ...existing, items: [...existing.items, item] });
    } else {
      groups.set(key, {
        proposalGroupId: item.proposalGroupId,
        sessionId: item.sessionId,
        items: [item],
      });
    }
  }
  return [...groups.values()];
}

/**
 * List every pending proposal group across a set of sessions in one read.
 *
 * @remarks
 * The cross-session counterpart of {@link listProposalGroups}, for surfaces that gather
 * decisions from many sessions at once (the Hub decision queue). It applies no authorization:
 * callers pass only session ids the viewer may already decide on.
 *
 * @param sessionIds - Sessions the caller has already authorized.
 * @returns pending groups ordered by session, then group id; members oldest-first.
 */
export async function listPendingProposalGroupsForSessions(
  sessionIds: readonly string[],
): Promise<z.input<typeof ProposalGroupOut>[]> {
  if (sessionIds.length === 0) return [];
  const rows = await db
    .select()
    .from(sessionActivity)
    .where(
      and(
        inArray(sessionActivity.sessionId, [...sessionIds]),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
        isNotNull(sessionActivity.proposalGroupId),
      ),
    )
    .orderBy(
      asc(sessionActivity.sessionId),
      asc(sessionActivity.proposalGroupId),
      asc(sessionActivity.createdAt),
      asc(sessionActivity.id),
    );
  return groupProposalRows(rows);
}

/**
 * Replace a pending proposal's tool input (inline ghost editing).
 *
 * @remarks
 * Only a still-`proposed` action with a stored `toolCall` is editable; approval then
 * executes the edited input verbatim. The summary is left as authored — the edit is a
 * refinement of the same intent, not a new action.
 *
 * @param sessionId - The owning session.
 * @param activityId - The proposed action to edit.
 * @param input - The replacement tool input.
 * @param authorization - Optional owner/organization constraint for the editing surface.
 * @returns the updated activity row.
 * @throws {NotFoundError} When the activity is not found in the org-scoped session.
 * @throws {ConflictError} When the activity is not an editable pending proposal.
 */
export async function editProposalInput(
  sessionId: string,
  activityId: string,
  input: Record<string, unknown>,
  authorization?: {
    readonly athenaOwnerUserId?: string;
    readonly registeredOrganizationId?: string;
  },
): Promise<ActivityRow> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(sessionActivity)
      .where(and(eq(sessionActivity.id, activityId), eq(sessionActivity.sessionId, sessionId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Activity not found');
    const action = row.body.action;
    if (row.type !== 'action' || row.approvalStatus !== 'proposed' || !action?.toolCall) {
      throw new ConflictError('Activity is not an editable pending proposal', 'already_answered');
    }
    requireOrdinaryProposal(action.toolCall.input);
    const inputOrganizationId = proposalInputOrganizationId(input);
    let organizationId = row.organizationId;
    if (authorization?.athenaOwnerUserId) {
      if (!inputOrganizationId) {
        throw new ConflictError('Proposal does not declare a workspace target');
      }
      const authorized = await tx
        .select({ id: actor.id })
        .from(actor)
        .where(
          and(
            eq(actor.userId, authorization.athenaOwnerUserId),
            eq(actor.organizationId, inputOrganizationId),
            eq(actor.kind, 'human'),
            eq(actor.status, 'active'),
            isNull(actor.archivedAt),
          ),
        )
        .limit(1);
      if (!authorized[0]) throw new NotFoundError('Workspace not found');
      organizationId = inputOrganizationId;
    } else if (
      authorization?.registeredOrganizationId &&
      inputOrganizationId &&
      inputOrganizationId !== authorization.registeredOrganizationId
    ) {
      throw new NotFoundError('Workspace not found');
    }
    // Approval may win after the initial read; never replace an already-reviewed tool input.
    const [updated] = await tx
      .update(sessionActivity)
      .set({
        organizationId,
        body: {
          ...row.body,
          action: { ...action, toolCall: { ...action.toolCall, input } },
        },
      })
      .where(
        and(
          eq(sessionActivity.id, activityId),
          eq(sessionActivity.sessionId, sessionId),
          eq(sessionActivity.approvalStatus, 'proposed'),
        ),
      )
      .returning();
    if (!updated)
      throw new ConflictError('Activity is not an editable pending proposal', 'already_answered');
    return updated;
  });
}
