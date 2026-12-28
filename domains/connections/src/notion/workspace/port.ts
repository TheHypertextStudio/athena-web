/** Provider boundary for adoption discovery; no mutation methods are exposed. */
import type { NotionWorkspaceSource, NotionWorkspaceSourceRef } from './contract';

/** A bounded provider search page. A partial result is never an empty complete census. */
export interface NotionWorkspaceSourcePage {
  readonly state: 'complete' | 'partial' | 'unavailable';
  /** Integrity gaps are sticky across normal provider continuation pages. */
  readonly hasGaps: boolean;
  readonly items: readonly NotionWorkspaceSourceRef[];
  readonly nextCursor: string | null;
}

/** Identity returned when verifying the connected Notion workspace. */
export interface NotionWorkspaceIdentity {
  workspaceId: string | null;
  botId: string;
}

/** Read-only capabilities needed before the owner can review adoption. */
export interface NotionWorkspacePort {
  /** Verify the connected workspace before reading work content. */
  identifyWorkspace(): Promise<NotionWorkspaceIdentity>;
  /** Search available source identities, following the caller's opaque cursor. */
  listSources(cursor?: string): Promise<NotionWorkspaceSourcePage>;
  /** Discover one source, including known sources that search no longer returns. */
  discoverSource(sourceId: string): Promise<NotionWorkspaceSource>;
}
