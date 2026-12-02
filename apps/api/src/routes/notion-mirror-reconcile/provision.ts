/**
 * `@docket/api` — two-wave database provisioning and schema patching for the Notion mirror.
 */
import type {
  NotionColumnBinding,
  NotionMirrorEntity,
} from '@docket/connections/notion/mirror-contract';
import type {
  MirrorColumnSpec,
  MirrorDatabaseSpec,
  ProvisionedMirrorDatabase,
} from '@docket/connections/notion/mirror-port';
import {
  MIRROR_ENTITY_SPECS,
  orderedColumns,
  provisionedKind,
} from '@docket/connections/notion/mirror-schema';
import { isProviderMissingObjectError, ProviderError } from '@docket/connections/provider-error';
import { db, notionMirrorDatabase, notionMirrorRow } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import type { MirrorDatabaseRow } from '../notion-mirror-design';
import {
  DATABASE_CREATE_RECOVERY_WINDOW_MS,
  MAX_REBUILD_PASSES,
  type MirrorContext,
} from './contracts';
import { loadEnabledDesigns } from './state';

type SchemaPatchOutcome = 'ok' | 'settling' | 'forgotten';

/**
 * Translate a designed binding into the provider's column spec.
 *
 * @remarks
 * The owning entity is an argument rather than inferred from the field name because different
 * entities use the same field name for different targets (`task.project` vs `initiative.projects`).
 * A relation whose target has not been provisioned yet resolves to `undefined` so the caller
 * withholds the column rather than pointing it somewhere wrong.
 */
function toColumnSpec(
  entity: NotionMirrorEntity,
  binding: NotionColumnBinding,
  dataSourceByEntity: ReadonlyMap<NotionMirrorEntity, string>,
): MirrorColumnSpec | undefined {
  const kind = provisionedKind(binding);
  if (kind !== 'relation') {
    return { field: binding.field, title: binding.title, kind };
  }
  const explicit = binding.relationDataSourceId;
  if (explicit !== undefined) {
    return { field: binding.field, title: binding.title, kind, relationDataSourceId: explicit };
  }
  // A person column rendered as a relation points at Docket's own People database rather than a
  // catalog relation target.
  const target =
    binding.representation === 'docket_people_table'
      ? 'person'
      : MIRROR_ENTITY_SPECS[entity].fields.find((f) => f.field === binding.field)?.relationEntity;
  const dataSourceId = target === undefined ? undefined : dataSourceByEntity.get(target);
  if (dataSourceId === undefined) return undefined;
  return { field: binding.field, title: binding.title, kind, relationDataSourceId: dataSourceId };
}

/** Map a design's bindings to provider specs, dropping relations with no target yet. */
function toColumnSpecs(
  entity: NotionMirrorEntity,
  bindings: readonly NotionColumnBinding[],
  dataSourceByEntity: ReadonlyMap<NotionMirrorEntity, string>,
): MirrorColumnSpec[] {
  return bindings.flatMap((b) => toColumnSpec(entity, b, dataSourceByEntity) ?? []);
}

/** Fold provisioned Notion property ids back into the stored bindings. */
function withPropertyIds(
  map: MirrorDatabaseRow['propertyMap'],
  ids: Readonly<Record<string, string>>,
): MirrorDatabaseRow['propertyMap'] {
  return Object.fromEntries(
    Object.entries(map).map(([field, b]) => [
      field,
      ids[field] === undefined ? b : { ...b, propertyId: ids[field] },
    ]),
  );
}

/**
 * Drop the Notion ids for a database that no longer exists, keeping the design.
 *
 * @remarks
 * Property ids are cleared too: a recreated database assigns new ones, and a stale id makes Notion
 * reject the row.
 */
async function forgetProvisionedDatabase(id: string): Promise<void> {
  const rows = await db
    .select()
    .from(notionMirrorDatabase)
    .where(eq(notionMirrorDatabase.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return;
  const cleared: Record<string, NotionColumnBinding> = {};
  for (const [field, binding] of Object.entries(row.propertyMap)) {
    const { propertyId: _dropped, ...rest } = binding;
    cleared[field] = rest;
  }
  await db
    .update(notionMirrorDatabase)
    .set({
      externalDatabaseId: null,
      externalDataSourceId: null,
      externalUrl: null,
      provisionedAt: null,
      propertyMap: cleared,
    })
    .where(eq(notionMirrorDatabase.id, id));
  // Row mirrors point at pages inside the deleted database.
  await db
    .delete(notionMirrorRow)
    .where(
      and(
        eq(notionMirrorRow.integrationId, row.integrationId),
        eq(notionMirrorRow.entityType, row.entityType),
      ),
    );
}

/** Recover an interrupted database creation before issuing a duplicate create. */
async function findExistingProvisionedDatabase(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  spec: MirrorDatabaseSpec,
): Promise<ProvisionedMirrorDatabase | undefined> {
  if (design.provisioningStartedAt === null) return undefined;
  const owned = await ctx.mirror.findProvisionedDatabases(spec, {
    createdAtOrAfter: design.provisioningStartedAt.toISOString(),
    createdBy: await ctx.mirror.botId(),
  });
  if (owned.length > 1) {
    throw new Error(
      `Notion contains more than one candidate for the ${spec.title} database; Docket will not guess which one to use.`,
    );
  }
  const provisioned = owned[0];
  const ageMs = ctx.now.getTime() - design.provisioningStartedAt.getTime();
  if (provisioned === undefined && ageMs < DATABASE_CREATE_RECOVERY_WINDOW_MS) {
    throw new ProviderError('Notion database creation is still being confirmed', {
      provider: 'notion',
      kind: 'ambiguous',
    });
  }
  return provisioned;
}

/** Wave one: create a missing database with scalar columns only. */
async function provisionMissingDatabase(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  parentPageId: string,
  dataSourceByEntity: Map<NotionMirrorEntity, string>,
): Promise<boolean> {
  if (design.externalDataSourceId !== null) return false;
  const scalars = orderedColumns(design.propertyMap).filter(
    (binding) => provisionedKind(binding) !== 'relation',
  );
  const spec: MirrorDatabaseSpec = {
    title: design.title,
    parentPageId,
    entityType: design.entityType,
    columns: toColumnSpecs(design.entityType, scalars, dataSourceByEntity),
  };
  let provisioned = await findExistingProvisionedDatabase(ctx, design, spec);
  if (provisioned === undefined) {
    await db
      .update(notionMirrorDatabase)
      .set({ provisioningStartedAt: ctx.now })
      .where(eq(notionMirrorDatabase.id, design.id));
    provisioned = await ctx.mirror.provisionDatabase(spec);
  }
  dataSourceByEntity.set(design.entityType, provisioned.externalDataSourceId);
  await db
    .update(notionMirrorDatabase)
    .set({
      externalDatabaseId: provisioned.externalDatabaseId,
      externalDataSourceId: provisioned.externalDataSourceId,
      externalUrl: provisioned.url ?? null,
      propertyMap: withPropertyIds(design.propertyMap, provisioned.propertyIds),
      provisionedAt: ctx.now,
      provisioningStartedAt: null,
    })
    .where(eq(notionMirrorDatabase.id, design.id));
  return true;
}

/** Wave two: patch relations and any newly added columns missing a property id. */
async function patchDatabaseSchema(
  ctx: MirrorContext,
  design: MirrorDatabaseRow,
  parentPageId: string,
  dataSourceByEntity: ReadonlyMap<NotionMirrorEntity, string>,
): Promise<SchemaPatchOutcome> {
  const [row] = await db
    .select()
    .from(notionMirrorDatabase)
    .where(eq(notionMirrorDatabase.id, design.id))
    .limit(1);
  if (!row?.externalDataSourceId) return 'ok';
  const columns = orderedColumns(row.propertyMap);
  const needsPatch = columns.some(
    (binding) => provisionedKind(binding) === 'relation' || binding.propertyId === undefined,
  );
  if (!needsPatch) return 'ok';
  try {
    const bindings = await ctx.mirror.updateDatabaseSchema(row.externalDataSourceId, {
      title: row.title,
      parentPageId,
      entityType: row.entityType,
      columns: toColumnSpecs(row.entityType, columns, dataSourceByEntity),
    });
    await db
      .update(notionMirrorDatabase)
      .set({ propertyMap: withPropertyIds(row.propertyMap, bindings.propertyIds) })
      .where(eq(notionMirrorDatabase.id, row.id));
    return 'ok';
  } catch (error) {
    if (!isProviderMissingObjectError(error)) throw error;
    const withinRecovery =
      row.provisionedAt !== null &&
      ctx.now.getTime() - row.provisionedAt.getTime() < DATABASE_CREATE_RECOVERY_WINDOW_MS;
    if (withinRecovery) return 'settling';
    await forgetProvisionedDatabase(row.id);
    return 'forgotten';
  }
}

/** Patch schemas for all provisioned designs and count settling or deleted databases. */
async function patchProvisionedSchemas(
  ctx: MirrorContext,
  designs: readonly MirrorDatabaseRow[],
  parentPageId: string,
  dataSourceByEntity: ReadonlyMap<NotionMirrorEntity, string>,
): Promise<{ forgotten: number; settling: number }> {
  let forgotten = 0;
  let settling = 0;
  for (const design of designs) {
    const outcome = await patchDatabaseSchema(ctx, design, parentPageId, dataSourceByEntity);
    if (outcome === 'settling') settling += 1;
    else if (outcome === 'forgotten') forgotten += 1;
  }
  return { forgotten, settling };
}

/**
 * Create every designed-but-missing database in Notion.
 *
 * @remarks
 * Ordered in two waves because a Notion relation must name an existing data source: every database
 * is created with its scalar columns first, then each is patched to add the relations now that
 * their targets exist. A single wave would either fail or silently drop every relation.
 *
 * Creation is skipped for a design that already carries an `externalDataSourceId`. The schema patch
 * still runs every pass for any design holding a relation column or newly added column without a
 * property id.
 *
 * @param ctx - The sync context.
 * @param parentPageId - The page to create the databases under.
 * @param rebuildsLeft - Remaining rebuild rounds; exhausting it throws.
 * @returns how many databases were created.
 */
export async function provisionMirror(
  ctx: MirrorContext,
  parentPageId: string,
  rebuildsLeft = MAX_REBUILD_PASSES,
): Promise<number> {
  const designs = await loadEnabledDesigns(ctx.orgId, ctx.integrationId);
  const dataSourceByEntity = new Map<NotionMirrorEntity, string>();
  for (const design of designs) {
    if (design.externalDataSourceId !== null) {
      dataSourceByEntity.set(design.entityType, design.externalDataSourceId);
    }
  }

  let created = 0;
  for (const design of designs) {
    if (await provisionMissingDatabase(ctx, design, parentPageId, dataSourceByEntity)) {
      created += 1;
    }
  }
  // Finish after wave one so Notion propagation delay does not look like deletion during wave two.
  if (created > 0) return created;

  const { forgotten, settling } = await patchProvisionedSchemas(
    ctx,
    designs,
    parentPageId,
    dataSourceByEntity,
  );
  if (settling > 0) return settling;

  if (forgotten > 0) {
    if (rebuildsLeft <= 0) {
      throw new Error(
        'Notion keeps reporting newly created databases as missing; stopped rebuilding.',
      );
    }
    created += await provisionMirror(ctx, parentPageId, rebuildsLeft - 1);
  }
  return created;
}
