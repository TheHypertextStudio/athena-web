/**
 * `@docket/api` — CRUD and target validation for Slack channel-to-work-object bindings.
 *
 * @remarks
 * Each `(organizationId, teamId, channelId)` maps to exactly one Docket Project, Initiative,
 * Program, or Team. Capture-default binding metadata (target and `broadcastMode`) is Free and
 * stays readable regardless of plan tier. Enabling living Channel Canvases (`canvasEnabled: true`)
 * is gated through {@link assertSlackFeatureAllowed} with `'channel_canvases'` (Paid tier).
 */
import {
  db,
  initiative,
  integration,
  organization,
  program,
  project,
  slackChannelBinding,
  team,
  type Database,
  type SlackBindingTargetKind,
} from '@docket/db';
import { resolveVocabularyTerm, type VocabularySkin } from '@docket/work/vocabulary';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { ApiError, NotFoundError, ValidationError } from '../../error';
import {
  assertSlackFeatureAllowed,
  listSlackCapabilitiesForOrg,
} from '../../lib/slack-entitlements';
import type {
  ChannelBindingListResult,
  ResolvedBindingTarget,
  SlackChannelBindingRow,
  SlackChannelBindingTargetOption,
  SlackChannelBindingView,
  UpsertChannelBindingInput,
} from './channel-bindings-schemas';

export * from './channel-bindings-schemas';

/** Optional filters for {@link listChannelBindings}. */
export interface ListChannelBindingsOptions {
  readonly teamId?: string;
  readonly database?: Database;
}

interface ResolvedSlackIntegration {
  readonly integrationId: string;
  readonly teamId: string;
}

interface IdNameRow {
  readonly id: string;
  readonly name: string;
}

type TargetNameLookup = (
  organizationId: string,
  targetId: string,
  database: Database,
) => Promise<string | null>;

/** Normalize a Slack channel display name by stripping leading `#` prefixes. */
export function normalizeChannelName(raw: string): string {
  return raw.trim().replace(/^#+/, '').trim();
}

function resolveTargetLabel(
  vocabulary: VocabularySkin | null | undefined,
  kind: SlackBindingTargetKind,
): string {
  return resolveVocabularyTerm(vocabulary, kind).singular;
}

async function loadOrgVocabulary(
  organizationId: string,
  database: Database,
): Promise<VocabularySkin | null> {
  const [row] = await database
    .select({ vocabulary: organization.vocabulary })
    .from(organization)
    .where(and(eq(organization.id, organizationId), isNull(organization.archivedAt)))
    .limit(1);
  if (!row) throw new NotFoundError('Organization not found');
  return row.vocabulary;
}

const TARGET_NAME_LOOKUPS: Readonly<Record<SlackBindingTargetKind, TargetNameLookup>> = {
  project: async (orgId, id, database) => {
    const [row] = await database
      .select({ name: project.name })
      .from(project)
      .where(and(eq(project.id, id), eq(project.organizationId, orgId), isNull(project.archivedAt)))
      .limit(1);
    return row?.name ?? null;
  },
  initiative: async (orgId, id, database) => {
    const [row] = await database
      .select({ name: initiative.name })
      .from(initiative)
      .where(
        and(
          eq(initiative.id, id),
          eq(initiative.organizationId, orgId),
          isNull(initiative.archivedAt),
        ),
      )
      .limit(1);
    return row?.name ?? null;
  },
  program: async (orgId, id, database) => {
    const [row] = await database
      .select({ name: program.name })
      .from(program)
      .where(and(eq(program.id, id), eq(program.organizationId, orgId), isNull(program.archivedAt)))
      .limit(1);
    return row?.name ?? null;
  },
  team: async (orgId, id, database) => {
    const [row] = await database
      .select({ name: team.name })
      .from(team)
      .where(and(eq(team.id, id), eq(team.organizationId, orgId), isNull(team.archivedAt)))
      .limit(1);
    return row?.name ?? null;
  },
};

async function findTargetName(
  organizationId: string,
  targetKind: SlackBindingTargetKind,
  targetId: string,
  database: Database,
): Promise<string | null> {
  return TARGET_NAME_LOOKUPS[targetKind](organizationId, targetId, database);
}

async function verifyBindingTarget(
  organizationId: string,
  targetKind: SlackBindingTargetKind,
  targetId: string,
  vocabulary: VocabularySkin | null,
  database: Database,
): Promise<ResolvedBindingTarget> {
  const name = await findTargetName(organizationId, targetKind, targetId, database);
  if (!name) {
    const label = resolveTargetLabel(vocabulary, targetKind);
    throw new NotFoundError(`${label} not found in this workspace.`);
  }
  return {
    kind: targetKind,
    id: targetId,
    name,
    label: resolveTargetLabel(vocabulary, targetKind),
  };
}

function resolveWorkspaceIdFromRow(
  requestedTeamId: string | undefined,
  connection: (typeof integration.$inferSelect)['connection'],
): string {
  const workspaceId = requestedTeamId ?? connection.externalWorkspaceId ?? '';
  if (!workspaceId) {
    throw new ValidationError([
      { path: ['teamId'], message: 'Slack workspace ID is required for channel bindings.' },
    ]);
  }
  return workspaceId;
}

async function resolveOrgSlackIntegration(
  organizationId: string,
  requestedIntegrationId: string | undefined,
  requestedTeamId: string | undefined,
  database: Database,
): Promise<ResolvedSlackIntegration> {
  if (requestedIntegrationId) {
    const [row] = await database
      .select({ id: integration.id, connection: integration.connection })
      .from(integration)
      .where(
        and(
          eq(integration.id, requestedIntegrationId),
          eq(integration.organizationId, organizationId),
          eq(integration.provider, 'slack'),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundError('Slack integration not found in this workspace.');
    }
    return {
      integrationId: row.id,
      teamId: resolveWorkspaceIdFromRow(requestedTeamId, row.connection),
    };
  }

  const [row] = await database
    .select({ id: integration.id, connection: integration.connection })
    .from(integration)
    .where(and(eq(integration.organizationId, organizationId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  if (!row) {
    throw new ApiError(
      409,
      'conflict',
      'Connect Slack in Organization Settings before binding channels.',
    );
  }
  return {
    integrationId: row.id,
    teamId: resolveWorkspaceIdFromRow(requestedTeamId, row.connection),
  };
}

function formatBindingView(
  row: SlackChannelBindingRow,
  targetName: string,
  targetLabel: string,
): SlackChannelBindingView {
  return {
    id: row.id,
    organizationId: row.organizationId,
    integrationId: row.integrationId,
    teamId: row.teamId,
    channelId: row.channelId,
    channelName: row.channelName,
    targetKind: row.targetKind,
    targetId: row.targetId,
    targetName,
    targetLabel,
    broadcastMode: row.broadcastMode,
    canvasEnabled: row.canvasEnabled,
    canvasId: row.canvasId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * List all channel bindings for an organization, including resolved target names and vocabulary
 * labels. Capture-default metadata remains readable on Free and Paid plans.
 */
export async function listChannelBindings(
  organizationId: string,
  options: ListChannelBindingsOptions = {},
): Promise<SlackChannelBindingView[]> {
  const database = options.database ?? db;
  const vocabulary = await loadOrgVocabulary(organizationId, database);
  const filters = [eq(slackChannelBinding.organizationId, organizationId)];
  if (options.teamId) {
    filters.push(eq(slackChannelBinding.teamId, options.teamId));
  }
  const rows = await database
    .select()
    .from(slackChannelBinding)
    .where(and(...filters))
    .orderBy(asc(slackChannelBinding.channelName), asc(slackChannelBinding.channelId));
  return Promise.all(
    rows.map(async (row) => {
      const targetName =
        (await findTargetName(row.organizationId, row.targetKind, row.targetId, database)) ??
        'Unavailable';
      return formatBindingView(row, targetName, resolveTargetLabel(vocabulary, row.targetKind));
    }),
  );
}

/**
 * List channel bindings alongside the org's paid Canvas entitlement state and default Slack
 * workspace ID for Settings views.
 */
export async function listChannelBindingsWithMeta(
  organizationId: string,
  database: Database = db,
): Promise<ChannelBindingListResult> {
  const [bindings, capabilities, latestIntg] = await Promise.all([
    listChannelBindings(organizationId, { database }),
    listSlackCapabilitiesForOrg(organizationId, database),
    database
      .select({ connection: integration.connection })
      .from(integration)
      .where(and(eq(integration.organizationId, organizationId), eq(integration.provider, 'slack')))
      .orderBy(desc(integration.updatedAt))
      .limit(1),
  ]);
  const teamId = latestIntg[0]?.connection.externalWorkspaceId ?? bindings[0]?.teamId ?? null;
  return {
    bindings,
    hasPaidCanvasPlan: capabilities.features.channel_canvases,
    teamId,
  };
}

/**
 * Read the single binding for `(organizationId, teamId, channelId)`, or `null` if unbound.
 */
export async function getChannelBindingForChannel(
  organizationId: string,
  teamId: string,
  channelId: string,
  database: Database = db,
): Promise<SlackChannelBindingRow | null> {
  const [row] = await database
    .select()
    .from(slackChannelBinding)
    .where(
      and(
        eq(slackChannelBinding.organizationId, organizationId),
        eq(slackChannelBinding.teamId, teamId),
        eq(slackChannelBinding.channelId, channelId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Create or replace the single Docket work-object binding for `(organizationId, teamId, channelId)`.
 *
 * @throws {NotFoundError} When the organization, Slack integration, or target object is missing or belongs to another org.
 * @throws {ProductRequiredError} When `canvasEnabled` is `true` and the org lacks an active Paid `shared_work` entitlement.
 * @throws {BillingGraceExpiredError} When `canvasEnabled` is `true` and the org's grace period expired.
 */
export async function upsertChannelBinding(
  input: UpsertChannelBindingInput,
  database: Database = db,
): Promise<SlackChannelBindingView> {
  const canvasEnabled = input.canvasEnabled ?? false;
  const broadcastMode = input.broadcastMode ?? 'contextual';
  const channelName = normalizeChannelName(input.channelName);
  if (!channelName) {
    throw new ValidationError([{ path: ['channelName'], message: 'Enter a Slack channel name.' }]);
  }

  const vocabulary = await loadOrgVocabulary(input.organizationId, database);
  if (canvasEnabled) {
    await assertSlackFeatureAllowed(input.organizationId, 'channel_canvases', database);
  }
  const target = await verifyBindingTarget(
    input.organizationId,
    input.targetKind,
    input.targetId,
    vocabulary,
    database,
  );
  const resolvedIntegration = await resolveOrgSlackIntegration(
    input.organizationId,
    input.integrationId,
    input.teamId,
    database,
  );

  const [saved] = await database
    .insert(slackChannelBinding)
    .values({
      organizationId: input.organizationId,
      integrationId: resolvedIntegration.integrationId,
      teamId: resolvedIntegration.teamId,
      channelId: input.channelId,
      channelName,
      targetKind: target.kind,
      targetId: target.id,
      broadcastMode,
      canvasEnabled,
      createdBy: input.createdBy ?? null,
    })
    .onConflictDoUpdate({
      target: [
        slackChannelBinding.organizationId,
        slackChannelBinding.teamId,
        slackChannelBinding.channelId,
      ],
      set: {
        integrationId: resolvedIntegration.integrationId,
        channelName,
        targetKind: target.kind,
        targetId: target.id,
        broadcastMode,
        canvasEnabled,
      },
    })
    .returning();

  if (!saved) {
    throw new ApiError(500, 'internal', 'Could not save the Slack channel binding.');
  }
  return formatBindingView(saved, target.name, target.label);
}

/**
 * Delete the channel binding for `(organizationId, teamId, channelId)`.
 *
 * @returns `true` when a binding row existed and was deleted; `false` otherwise.
 */
export async function deleteChannelBinding(
  organizationId: string,
  teamId: string,
  channelId: string,
  database: Database = db,
): Promise<boolean> {
  const deleted = await database
    .delete(slackChannelBinding)
    .where(
      and(
        eq(slackChannelBinding.organizationId, organizationId),
        eq(slackChannelBinding.teamId, teamId),
        eq(slackChannelBinding.channelId, channelId),
      ),
    )
    .returning({ id: slackChannelBinding.id });
  return deleted.length > 0;
}

/**
 * Resolve the effective Slack team ID for a binding operation when a caller omits `teamId`.
 */
export async function resolveBindingTeamId(
  organizationId: string,
  requestedTeamId: string | undefined,
  channelId: string,
  database: Database = db,
): Promise<string | null> {
  if (requestedTeamId) return requestedTeamId;
  const [byChannel] = await database
    .select({ teamId: slackChannelBinding.teamId })
    .from(slackChannelBinding)
    .where(
      and(
        eq(slackChannelBinding.organizationId, organizationId),
        eq(slackChannelBinding.channelId, channelId),
      ),
    )
    .limit(1);
  if (byChannel) return byChannel.teamId;
  const [latestIntg] = await database
    .select({ connection: integration.connection })
    .from(integration)
    .where(and(eq(integration.organizationId, organizationId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  return latestIntg?.connection.externalWorkspaceId ?? null;
}

/**
 * Persist the Slack Canvas file ID returned by `canvases.create` on one binding row.
 */
export async function updateChannelBindingCanvasId(
  organizationId: string,
  bindingId: string,
  canvasId: string,
  database: Database = db,
): Promise<void> {
  await database
    .update(slackChannelBinding)
    .set({ canvasId })
    .where(
      and(
        eq(slackChannelBinding.id, bindingId),
        eq(slackChannelBinding.organizationId, organizationId),
      ),
    );
}

/**
 * List bindable non-archived public work objects in an organization for Settings pickers.
 */
export async function listBindableTargets(
  organizationId: string,
  database: Database = db,
): Promise<SlackChannelBindingTargetOption[]> {
  const vocabulary = await loadOrgVocabulary(organizationId, database);
  const [projects, initiatives, programs, teams] = await Promise.all([
    database
      .select({ id: project.id, name: project.name })
      .from(project)
      .where(
        and(
          eq(project.organizationId, organizationId),
          eq(project.visibility, 'public'),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(asc(project.name)),
    database
      .select({ id: initiative.id, name: initiative.name })
      .from(initiative)
      .where(and(eq(initiative.organizationId, organizationId), isNull(initiative.archivedAt)))
      .orderBy(asc(initiative.name)),
    database
      .select({ id: program.id, name: program.name })
      .from(program)
      .where(
        and(
          eq(program.organizationId, organizationId),
          eq(program.visibility, 'public'),
          isNull(program.archivedAt),
        ),
      )
      .orderBy(asc(program.name)),
    database
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(
        and(
          eq(team.organizationId, organizationId),
          eq(team.visibility, 'public'),
          isNull(team.archivedAt),
        ),
      )
      .orderBy(asc(team.name)),
  ]);

  const mapRows = (
    kind: SlackBindingTargetKind,
    rows: readonly IdNameRow[],
  ): SlackChannelBindingTargetOption[] => {
    const label = resolveTargetLabel(vocabulary, kind);
    return rows.map((row) => ({ kind, id: row.id, name: row.name, label }));
  };

  return [
    ...mapRows('project', projects),
    ...mapRows('initiative', initiatives),
    ...mapRows('program', programs),
    ...mapRows('team', teams),
  ];
}
