/**
 * `@docket/api` — remote MCP connection loading and OAuth refresh for {@link openToolbox}.
 */
import type { TurnToolDef } from '@docket/athena/turn';
import {
  db,
  integration,
  integrationCredential,
  personalMcpConnection,
  personalMcpCredential,
} from '@docket/db';
import {
  mcpOAuthTokenNeedsRefresh,
  parseMcpOAuthCredential,
  refreshMcpOAuthCredential,
  type McpOpenOptions,
  type RemoteMcpSession,
  type RemoteToolDescriptor,
} from '@docket/integrations';
import { and, eq } from 'drizzle-orm';

import { getContainer } from '../container';
import { sealCredential, unsealCredential } from '../lib/credentials';
import {
  ELICITATION_CLIENT_CAPABILITY,
  installElicitationHandler,
} from '../services/elicitation-mcp';
import type { ToolAnnotationHints } from './approval-policy';

/** Descriptor for one connected remote MCP integration row. */
export interface RemoteMcpRow {
  readonly id: string;
  readonly url: string;
  readonly alias: string;
  readonly name: string;
}

/** Executor identity subset needed to resolve remote MCP connections. */
export type RemoteToolboxExecutor =
  | { readonly kind: 'athena'; readonly ownerUserId: string }
  | {
      readonly kind: 'registered_agent';
      readonly organizationId: string;
      readonly agentId: string;
    };

/** Active remote MCP session entry keyed by server identifier. */
export interface RemoteToolboxSessionEntry {
  readonly id: string;
  readonly name: string;
  readonly session: RemoteMcpSession;
}

/** Result of opening every connected remote MCP server for a session. */
export interface OpenedRemoteToolbox {
  readonly remoteSessions: Map<string, RemoteToolboxSessionEntry>;
  readonly remoteDefs: readonly TurnToolDef[];
  readonly remoteAnnotations: ReadonlyMap<string, ToolAnnotationHints>;
}

async function resolveRemoteRows(
  executor: RemoteToolboxExecutor,
): Promise<readonly RemoteMcpRow[]> {
  if (executor.kind === 'registered_agent') {
    const rows = await db
      .select({ id: integration.id, config: integration.config })
      .from(integration)
      .where(
        and(
          eq(integration.organizationId, executor.organizationId),
          eq(integration.provider, 'mcp'),
          eq(integration.status, 'connected'),
        ),
      );
    return rows.map((row) => {
      const config = row.config as unknown as { readonly url: string; readonly alias: string };
      return { id: row.id, url: config.url, alias: config.alias, name: config.alias };
    });
  }
  return db
    .select({
      id: personalMcpConnection.id,
      url: personalMcpConnection.url,
      alias: personalMcpConnection.alias,
      name: personalMcpConnection.name,
    })
    .from(personalMcpConnection)
    .where(
      and(
        eq(personalMcpConnection.ownerUserId, executor.ownerUserId),
        eq(personalMcpConnection.status, 'connected'),
      ),
    );
}

async function resolveBearerToken(
  executor: RemoteToolboxExecutor,
  row: RemoteMcpRow,
): Promise<string | undefined> {
  const credRows =
    executor.kind === 'registered_agent'
      ? await db
          .select({ ciphertext: integrationCredential.ciphertext })
          .from(integrationCredential)
          .where(eq(integrationCredential.integrationId, row.id))
          .limit(1)
      : await db
          .select({ ciphertext: personalMcpCredential.ciphertext })
          .from(personalMcpCredential)
          .where(
            and(
              eq(personalMcpCredential.connectionId, row.id),
              eq(personalMcpCredential.ownerUserId, executor.ownerUserId),
            ),
          )
          .limit(1);
  const stored = credRows[0] ? unsealCredential(credRows[0].ciphertext) : undefined;
  const oauth = stored ? parseMcpOAuthCredential(stored) : null;
  if (!oauth) return stored;
  if (oauth.kind !== 'mcp_oauth') return undefined;
  if (!mcpOAuthTokenNeedsRefresh(oauth)) return oauth.tokens.access_token;
  const refreshed = await refreshMcpOAuthCredential(oauth);
  const sealed = sealCredential(JSON.stringify(refreshed));
  if (executor.kind === 'registered_agent') {
    await db
      .update(integrationCredential)
      .set({ ciphertext: sealed })
      .where(eq(integrationCredential.integrationId, row.id));
  } else {
    await db
      .update(personalMcpCredential)
      .set({ ciphertext: sealed })
      .where(
        and(
          eq(personalMcpCredential.connectionId, row.id),
          eq(personalMcpCredential.ownerUserId, executor.ownerUserId),
        ),
      );
  }
  return refreshed.tokens.access_token;
}

async function markConnectionErrored(
  executor: RemoteToolboxExecutor,
  row: RemoteMcpRow,
  cause: unknown,
): Promise<void> {
  const patch = {
    status: 'error' as const,
    lastError: cause instanceof Error ? cause.message : 'Connection failed',
    lastErrorAt: new Date(),
  };
  if (executor.kind === 'registered_agent') {
    await db.update(integration).set(patch).where(eq(integration.id, row.id));
    return;
  }
  await db
    .update(personalMcpConnection)
    .set(patch)
    .where(
      and(
        eq(personalMcpConnection.id, row.id),
        eq(personalMcpConnection.ownerUserId, executor.ownerUserId),
      ),
    );
}

/**
 * Open all connected remote MCP servers for the given executor and wire session elicitation when
 * a hosting `sessionId` is present.
 *
 * @param executor - Athena owner or registered-agent executor identity.
 * @param sessionId - Hosting agent session id, or `null` when opening outside a session.
 * @returns Opened sessions, namespaced tool definitions, and remote annotations.
 */
export async function openRemoteToolboxConnections(
  executor: RemoteToolboxExecutor,
  sessionId: string | null,
  includeTool: (tool: RemoteToolDescriptor) => boolean,
): Promise<OpenedRemoteToolbox> {
  const remoteSessions = new Map<
    string,
    { readonly id: string; readonly name: string; readonly session: RemoteMcpSession }
  >();
  const remoteDefs: TurnToolDef[] = [];
  const remoteAnnotations = new Map<string, ToolAnnotationHints>();

  for (const row of await resolveRemoteRows(executor)) {
    try {
      const bearerToken = await resolveBearerToken(executor, row);
      const endpoint = { url: row.url, ...(bearerToken ? { bearerToken } : {}) };
      const openOptions: readonly McpOpenOptions[] = sessionId
        ? [
            {
              capabilities: { ...ELICITATION_CLIENT_CAPABILITY },
              configureClient: (mcpClient) => {
                installElicitationHandler(mcpClient, { sessionId, serverName: row.name });
              },
            },
          ]
        : [];
      const session = await getContainer().mcpConnector.open(endpoint, ...openOptions);
      const tools = await session.listTools();
      remoteSessions.set(row.alias, { id: row.id, name: row.name, session });
      for (const tool of tools) {
        if (!includeTool(tool)) continue;
        const namespaced = `${row.alias}__${tool.name}`;
        if (tool.annotations) remoteAnnotations.set(namespaced, tool.annotations);
        remoteDefs.push({
          name: namespaced,
          description: `[${row.alias}] ${tool.description}`,
          inputSchema: tool.inputSchema,
        });
      }
    } catch (cause) {
      await markConnectionErrored(executor, row, cause);
    }
  }

  return { remoteSessions, remoteDefs, remoteAnnotations };
}
