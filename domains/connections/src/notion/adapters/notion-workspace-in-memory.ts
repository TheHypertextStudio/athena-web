/** Behavioral read-only source discovery for local development and acceptance tests. */
import type { NotionWorkspaceSource } from '../workspace/contract';
import type { NotionWorkspacePort, NotionWorkspaceSourcePage } from '../workspace/port';
import { unavailableNotionSource } from './notion-workspace-values';

/** Synthetic workspace identity and sources for {@link InMemoryNotionWorkspace}. */
export interface InMemoryNotionWorkspaceSeed {
  readonly workspaceId: string;
  readonly sources: readonly NotionWorkspaceSource[];
}

/** In-memory source facts are explicit; an empty local workspace contains no invented work. */
export class InMemoryNotionWorkspace implements NotionWorkspacePort {
  private readonly sources: ReadonlyMap<string, NotionWorkspaceSource>;
  private readonly workspaceId: string;

  /** Seed a synthetic workspace without any provider account or mutation methods. */
  constructor(input: InMemoryNotionWorkspaceSeed) {
    this.workspaceId = input.workspaceId;
    this.sources = new Map(
      input.sources.map((source) => [source.sourceId, structuredClone(source)]),
    );
  }

  /** Return this adapter's explicit workspace identity. */
  async identifyWorkspace(): Promise<{ workspaceId: string; botId: string }> {
    return { workspaceId: this.workspaceId, botId: 'local-discovery-bot' };
  }

  /** Return a complete identity list; source content remains behind discoverSource. */
  async listSources(): Promise<NotionWorkspaceSourcePage> {
    return {
      state: 'complete',
      hasGaps: false,
      nextCursor: null,
      items: [...this.sources.values()].map(({ sourceId, databaseId, title }) => ({
        sourceId,
        databaseId,
        title,
      })),
    };
  }

  /** An unknown source is unavailable, never a fabricated empty database. */
  async discoverSource(sourceId: string): Promise<NotionWorkspaceSource> {
    return structuredClone(this.sources.get(sourceId) ?? unavailableNotionSource(sourceId));
  }
}
