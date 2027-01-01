/**
 * `@docket/db` — Drizzle schema, the driver-select client, ULID generator, enums,
 * jsonb shapes, and relations. The single SQL owner for the whole monorepo.
 *
 * @remarks
 * Import tables/enums/types from here (`import { task, db, genId } from '@docket/db'`).
 * The `db` client is lazy, so importing this barrel is side-effect-free.
 */
export { genId } from './id';
export {
  closeDb,
  db,
  fullSchema,
  listenToChannel,
  onDatabaseQuery,
  setDatabaseQueryObserver,
  setPgliteTemplate,
} from './client';
export type { Database, DatabaseQueryObserver } from './client';
export * from './types';
export * from './schema';
export * from './relations';
export {
  STAFF_ROLES,
  DEFAULT_STAFF_ROLE,
  isStaffRole,
  staffRank,
  grantStaffByEmail,
  parseStaffTarget,
  parseStaffTargets,
  roleForIdentifier,
  bootstrapRoleFor,
  type StaffRole,
  type StaffTarget,
  type GrantStaffOptions,
  type GrantStaffResult,
} from './seed';
export {
  seedWorkspaceStatuses,
  seedWorkspaceWorkDefaults,
  statusLookupKey,
  type SeededStatuses,
} from './seed-statuses';

/** Canonical engineering alias for the existing template definition table. */
export { template as workType } from './schema/work-template';
export { seedBaseWorkTemplates, type SeededWorkTemplates } from './seed-work-templates';

export * from './blueprint-invocation';
export {
  persistBlueprintProjection,
  type BlueprintProjectionInput,
  type BlueprintProjectionTransaction,
} from './work-template-blueprint-projection';

export {
  registerRetainedDateOwnership,
  markRetainedDatesManual,
  type RetainedDateSourceScope,
  type RetainedDateRegistration,
  type RetainedDateOwnershipMutation,
} from './retained-date-ownership';
export {
  recoverRetainedRootResolution,
  type RetainedRootResolutionScope,
} from './retained-root-resolution';

export * from './work-schedule-storage';
export * from './work-schedule-history';
export type { NativeScheduleDateOwnership } from './schema/work-schedule-date-ownership';
export { backfillWorkScheduleArchives, hashScheduleArchive } from './work-schedule-archive';

export * from './invocation-revision-backfill';
export * from './invocation-revision-proof';

export { backfillWorkTemplateBlueprints } from './work-template-blueprint-backfill';
export {
  preparePrivateIdentityNamespace,
  type PrivateIdentityNamespaceOptions,
  type PrivateIdentityNamespaceProgress,
} from './work-template-identity-namespace';
export {
  preparePrivateAliasReferences,
  type PrivateAliasReferenceOptions,
  type PrivateAliasReferenceProgress,
} from './work-template-alias-reference-checkpoint';
