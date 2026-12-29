/**
 * `domain packages` - pure provider capability catalog.
 *
 * @remarks
 * This file intentionally carries no server/runtime dependencies. API routes and web UI code can
 * share provider ids, capability flags, and identity/source mappings without importing adapter
 * implementations from `@docket/integrations`.
 */
import type { SourceSystemKind } from './event';
import type { OAuthIdentityProvider } from '@docket/identity-access/identity-contract';
import type { IntegrationPattern, IntegrationRole } from './integration';

/** Provider ids that expose the Connector port. */
export const CONNECTOR_PROVIDER_IDS = [
  'gmail',
  'gtasks',
  'calendar',
  'drive',
  'github',
  'linear',
  'notion',
] as const;
/** Connector-provider id value. */
export type ConnectorProviderId = (typeof CONNECTOR_PROVIDER_IDS)[number];

/** Provider ids that expose an inbound webhook observer. */
export const WEBHOOK_PROVIDER_IDS = ['github', 'linear', 'notion', 'slack'] as const;
/** Webhook-provider id value. */
export type WebhookProviderId = (typeof WEBHOOK_PROVIDER_IDS)[number];

/**
 * Provider ids Docket can *poll* for a person's own activity.
 *
 * @remarks
 * The complement of {@link WEBHOOK_PROVIDER_IDS}, not a subset of it: a provider needs polling
 * precisely when it will not push. Gmail exposes no webhook at all, and GitHub's only covers repos
 * where the App is installed — which is not the same set as the repos somebody opens pull requests
 * against, so the two coexist and converge on the same deduped log.
 *
 * Google Calendar is deliberately absent. Its data is already synced into Docket's own
 * `calendar_item` tables with their own credentials and sync tokens, so its activity is projected
 * locally rather than re-fetched; a second credential path and a second "have we seen this" store
 * would be exactly the drift the connector-reliability invariant forbids.
 */
export const ACTIVITY_PROVIDER_IDS = ['github', 'gmail'] as const;
/** Activity-provider id value. */
export type ActivityProviderId = (typeof ACTIVITY_PROVIDER_IDS)[number];

/**
 * Provider ids whose work import honors `ImportWorkInput.since` and returns only rows changed
 * since that cursor.
 *
 * @remarks
 * For these providers a linked task missing from an incremental read is unchanged at the provider,
 * so the reconciler pushes its local edits. Every other provider returns its full read, where a
 * missing task was filtered out or removed.
 */
export const INCREMENTAL_IMPORT_PROVIDER_IDS = ['notion'] as const;

/**
 * Whether a provider's work import returns only rows changed since the requested cursor.
 *
 * @param provider - The provider id to check.
 * @returns true for providers listed in {@link INCREMENTAL_IMPORT_PROVIDER_IDS}.
 */
export function importsChangedRowsOnly(provider: string): boolean {
  return (INCREMENTAL_IMPORT_PROVIDER_IDS as readonly string[]).includes(provider);
}

/** Provider ids shown in the Connections directory. */
export const DIRECTORY_PROVIDER_IDS = [...CONNECTOR_PROVIDER_IDS, 'slack'] as const;
/** Directory-provider id value. */
export type DirectoryProviderId = (typeof DIRECTORY_PROVIDER_IDS)[number];

/** Static provider metadata shared by API and web surfaces. */
export interface ProviderCatalogEntry {
  /** Stable provider id. */
  readonly id: DirectoryProviderId;
  /** Human-readable provider name. */
  readonly name: string;
  /** Whether this provider exposes connector sync/import. */
  readonly connector: boolean;
  /** Whether this provider has inbound webhook observation. */
  readonly webhook: boolean;
  /** Whether Docket can poll this provider for the connected person's own activity. */
  readonly activity: boolean;
  /** Whether this provider is shown in the Connections directory. */
  readonly directory: boolean;
  /** Whether this provider is offered for one-time import in Settings -> Import. */
  readonly migratable: boolean;
  /** The connect-directory relationship pattern. */
  readonly pattern: IntegrationPattern;
  /** Roles the provider contributes when connected. */
  readonly roles: readonly IntegrationRole[];
  /** Connect-directory grouping key. */
  readonly category: string;
  /** Canonical event source-system badge, when the provider emits events. */
  readonly sourceSystem: SourceSystemKind | null;
  /** Better Auth identity provider that funds API access for connector calls. */
  readonly connectorIdentityProvider: OAuthIdentityProvider | null;
  /** Better Auth identity provider that can resolve external event participants. */
  readonly sourceIdentityProvider: OAuthIdentityProvider | null;
}

/** Shared provider catalog keyed by provider id. */
export const PROVIDER_CATALOG = {
  github: {
    id: 'github',
    name: 'GitHub',
    connector: true,
    webhook: true,
    activity: true,
    directory: true,
    migratable: false,
    pattern: 'connector',
    roles: ['code', 'work'],
    category: 'engineering',
    sourceSystem: 'github',
    connectorIdentityProvider: 'github',
    sourceIdentityProvider: 'github',
  },
  linear: {
    id: 'linear',
    name: 'Linear',
    connector: true,
    webhook: true,
    activity: false,
    directory: true,
    migratable: true,
    pattern: 'connector',
    roles: ['work'],
    category: 'project-management',
    sourceSystem: 'linear',
    connectorIdentityProvider: 'linear',
    sourceIdentityProvider: 'linear',
  },
  gmail: {
    id: 'gmail',
    name: 'Gmail',
    connector: true,
    webhook: false,
    activity: true,
    directory: true,
    migratable: false,
    pattern: 'connector',
    roles: ['signal'],
    category: 'communication',
    sourceSystem: 'gmail',
    connectorIdentityProvider: 'google',
    sourceIdentityProvider: 'google',
  },
  calendar: {
    id: 'calendar',
    name: 'Google Calendar',
    connector: true,
    webhook: false,
    activity: false,
    directory: true,
    migratable: false,
    pattern: 'connector',
    roles: ['time'],
    category: 'communication',
    sourceSystem: 'google_calendar',
    connectorIdentityProvider: 'google',
    sourceIdentityProvider: 'google',
  },
  drive: {
    id: 'drive',
    name: 'Google Drive',
    connector: true,
    webhook: false,
    activity: false,
    directory: true,
    migratable: false,
    pattern: 'connector',
    // `context`, not `work`: Drive contributes documents to reference, never work items to sync,
    // so it must not be scheduled for a task-mirror pass.
    roles: ['context'],
    category: 'documents',
    sourceSystem: 'google_drive',
    connectorIdentityProvider: 'google',
    sourceIdentityProvider: null,
  },
  gtasks: {
    id: 'gtasks',
    name: 'Google Tasks',
    connector: true,
    webhook: false,
    activity: false,
    directory: true,
    migratable: true,
    pattern: 'connector',
    roles: ['work'],
    category: 'project-management',
    sourceSystem: null,
    connectorIdentityProvider: 'google',
    sourceIdentityProvider: null,
  },
  notion: {
    id: 'notion',
    name: 'Notion',
    connector: true,
    webhook: true,
    activity: false,
    directory: true,
    migratable: false,
    // `connector`, not `migration`: the sync is ONGOING and two-way, so it needs the
    // `syncMode`/`writeBack` semantics only the connector pattern carries. That Docket holds the
    // source of truth on conflict is a property of the conflict policy (`writeBack` + the
    // Docket-wins reconciler), not of the pattern. See `docs/engineering/specs/notion-sync.md`.
    pattern: 'connector',
    roles: ['work', 'context'],
    category: 'project-management',
    // Notion webhooks wake the mirror's pull-back; they are NOT an activity-feed source, so it
    // still contributes no event badge. Adding a `source_system` member would mean a migration in
    // service of drafts nothing renders — see `observer-notion.ts`.
    sourceSystem: null,
    connectorIdentityProvider: 'notion',
    sourceIdentityProvider: null,
  },
  slack: {
    id: 'slack',
    name: 'Slack',
    connector: false,
    webhook: true,
    activity: false,
    directory: true,
    migratable: false,
    pattern: 'connector',
    roles: ['signal'],
    category: 'communication',
    sourceSystem: 'slack',
    connectorIdentityProvider: null,
    sourceIdentityProvider: null,
  },
} as const satisfies Record<DirectoryProviderId, ProviderCatalogEntry>;

/** Return the canonical source-system badge for a provider, if it emits events. */
export function providerSourceSystem(provider: DirectoryProviderId): SourceSystemKind | null {
  return PROVIDER_CATALOG[provider].sourceSystem;
}

/** Return the Better Auth provider whose grant funds a connector provider. */
export function connectorIdentityProvider(provider: ConnectorProviderId): OAuthIdentityProvider {
  return PROVIDER_CATALOG[provider].connectorIdentityProvider;
}

/** Return the linked identity provider that can resolve participants from an event source. */
export function sourceIdentityProvider(source: SourceSystemKind): OAuthIdentityProvider | null {
  for (const entry of Object.values(PROVIDER_CATALOG)) {
    if (entry.sourceSystem === source) return entry.sourceIdentityProvider;
  }
  return null;
}
