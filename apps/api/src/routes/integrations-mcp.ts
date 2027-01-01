/** `@docket/api` — remote-MCP integrations router (`/v1/orgs/:orgId/integrations/mcp`). */
import { db, integration, integrationCredential } from '@docket/db';
import { beginMcpOAuthAuthorization, parseMcpOAuthCredential } from '@docket/integrations';
import {
  McpIntegrationCreate,
  McpIntegrationOut,
  McpIntegrationUpdate,
} from '@docket/connections/integration-contract';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { CursorQuery, pageOf } from '../contracts/pagination';
import { getContainer } from '../container';
import { env } from '../env';
import { ConflictError, NotFoundError } from '../error';
import { sealCredential } from '../lib/credentials';
import { unsealIntegrationCredential } from '../lib/credential-recovery';
import { signConnectState } from '../lib/oauth-state';
import { created, ok } from '../lib/ok';
import { pageResult, seekAfter } from '../lib/list-cursor';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { productCapabilityGuard } from '../product-capability';

/** The db row shape this router serializes. */
type IntegrationRow = typeof integration.$inferSelect;

/** The `config` shape an `provider='mcp'` integration row carries. */
export interface McpConfig {
  readonly url: string;
  readonly label: string;
  readonly alias: string;
  readonly toolCount?: number;
  readonly authMode?: 'oauth' | 'bearer' | 'none';
  /** The scope granted on the last successful OAuth approval (visibility only, never enforced). */
  readonly oauthScope?: string | null;
}

/** Read the MCP config off a row (rows this router creates always carry it). */
export function mcpConfig(row: IntegrationRow): McpConfig {
  return row.config as unknown as McpConfig;
}

/** Serialize one MCP integration row (never the credential). */
function toMcpOut(row: IntegrationRow): z.input<typeof McpIntegrationOut> {
  const config = mcpConfig(row);
  return {
    id: row.id,
    organizationId: row.organizationId,
    url: config.url,
    label: config.label,
    alias: config.alias,
    authMode: config.authMode ?? 'none',
    status: row.status,
    toolCount: typeof config.toolCount === 'number' ? config.toolCount : null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    oauthScope: config.oauthScope ?? null,
  };
}

/** Load an org-scoped `provider='mcp'` integration row, or 404. */
async function loadMcpIntegration(orgId: string, id: string): Promise<IntegrationRow> {
  const rows = await db
    .select()
    .from(integration)
    .where(
      and(
        eq(integration.id, id),
        eq(integration.organizationId, orgId),
        eq(integration.provider, 'mcp'),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Integration not found');
  return rows[0];
}

/**
 * Health-check one MCP integration: open it with the org's stored credential and
 * `tools/list`. Promotes to `connected` (stamping `toolCount`) or demotes to `error`
 * with the reason — connection state is only ever earned by a real round trip.
 */
export async function verifyIntegration(row: IntegrationRow): Promise<IntegrationRow> {
  const config = mcpConfig(row);
  const credRows = await db
    .select({ ciphertext: integrationCredential.ciphertext })
    .from(integrationCredential)
    .where(eq(integrationCredential.integrationId, row.id))
    .limit(1);
  const storedCredential = credRows[0]
    ? await unsealIntegrationCredential(row.id, credRows[0].ciphertext)
    : undefined;
  const oauthCredential = storedCredential ? parseMcpOAuthCredential(storedCredential) : null;
  const bearerToken =
    oauthCredential?.kind === 'mcp_oauth'
      ? oauthCredential.tokens.access_token
      : oauthCredential
        ? undefined
        : storedCredential;

  let patch: Partial<typeof integration.$inferInsert>;
  try {
    const session = await getContainer().mcpConnector.open({
      url: config.url,
      ...(bearerToken ? { bearerToken } : {}),
    });
    try {
      const tools = await session.listTools();
      patch = {
        status: 'connected',
        lastError: null,
        lastErrorAt: null,
        config: { ...config, toolCount: tools.length },
      };
    } finally {
      await session.close();
    }
  } catch (cause) {
    patch = {
      status: 'error',
      lastError: cause instanceof Error ? cause.message : 'Connection failed',
      lastErrorAt: new Date(),
    };
  }

  const [updated] = await db
    .update(integration)
    .set(patch)
    .where(eq(integration.id, row.id))
    .returning();
  /* v8 ignore next -- @preserve defensive: update always returns a row */
  if (!updated) throw new Error('integration update returned no row');
  return updated;
}

const idParam = z.object({ id: z.string() });
const mcpAuthorizationOut = z.object({ authorizationUrl: z.url() });
const mcpServerPreviewIn = z.object({ url: z.url() });
const mcpServerPreviewOut = z.object({ name: z.string().min(1).max(80) });

/** The public callback endpoint supplied to every third-party MCP authorization server. */
function mcpOAuthRedirectUrl(): string {
  return `${env.API_URL}/internal/integrations/mcp/callback`;
}

/** The public CIMD document URL when the API is deployed behind HTTPS. */
function mcpOAuthClientMetadataUrl(): string | undefined {
  return env.API_URL.startsWith('https://')
    ? `${env.API_URL}/.well-known/mcp-client.json`
    : undefined;
}

const router = new Hono<AppEnv>()
  .use('*', productCapabilityGuard('integrations'))
  .get(
    '/',
    apiDoc({
      tag: 'Integrations',
      summary: 'List remote MCP servers',
      response: pageOf(McpIntegrationOut),
      description: `List the org's connected remote MCP servers in \`createdAt ASC, id ASC\` order. Pages default to 50 items, accept at most 100, and omit \`nextCursor\` at exhaustion. Credentials are never returned.`,
    }),
    zQuery(CursorQuery),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { cursor, limit } = c.req.valid('query');
      const rows = await db
        .select()
        .from(integration)
        .where(
          and(
            eq(integration.organizationId, orgId),
            eq(integration.provider, 'mcp'),
            seekAfter(integration.createdAt, integration.id, cursor, 'asc'),
          ),
        )
        .orderBy(asc(integration.createdAt), asc(integration.id))
        .limit(limit + 1);
      return ok(
        c,
        pageOf(McpIntegrationOut),
        pageResult(rows.map(toMcpOut), limit, (item) => new Date(item.createdAt)),
      );
    },
  )
  .post(
    '/preview',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Preview a remote MCP server name',
      capability: 'manage',
      response: mcpServerPreviewOut,
      description:
        'Initialize the remote MCP server without storing a connection and return its advertised name for the connector form.',
    }),
    zJson(mcpServerPreviewIn),
    async (c) => {
      const { url } = c.req.valid('json');
      const session = await getContainer().mcpConnector.open({ url });
      try {
        const server = session.serverInfo();
        return ok(c, mcpServerPreviewOut, { name: server.title ?? server.name });
      } finally {
        await session.close();
      }
    },
  )
  .post(
    '/',
    capabilityGuard('manage'),
    apiDoc({
      status: 201,
      tag: 'Integrations',
      summary: 'Connect a remote MCP server',
      capability: 'manage',
      response: McpIntegrationOut,
      description: `Connect a remote MCP server (Streamable HTTP) the org's agents may use. The optional \`bearerToken\` is the ORG'S credential — sealed AES-256-GCM at rest (\`CREDENTIALS_ENCRYPTION_KEY\` required to store one), never returned, and never a caller's token (the no-passthrough MUST: agents reach remote services only with org-held credentials). Connecting performs a live \`tools/list\` health check; the returned {@link McpIntegrationOut} carries \`connected\` + \`toolCount\` on success or \`error\` + \`lastError\` on failure — a connection is never reported healthy without a real round trip. \`alias\` (unique per org) becomes the tool namespace: Athena sees this server's tools as \`<alias>__<name>\`. Requires \`manage\` — linking an external system is an org-configuration act.`,
    }),
    zJson(McpIntegrationCreate),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const body = c.req.valid('json');
      // Preserve the original bearer-token API for programmatic callers while making the web
      // experience OAuth-first. New callers should always send authMode explicitly.
      const authMode = body.authMode ?? (body.bearerToken ? 'bearer' : 'oauth');

      const existing = await db
        .select({ id: integration.id, config: integration.config })
        .from(integration)
        .where(and(eq(integration.organizationId, orgId), eq(integration.provider, 'mcp')));
      if (existing.some((row) => (row.config as unknown as McpConfig).alias === body.alias)) {
        throw new ConflictError(
          `Alias "${body.alias}" is already in use in this organization`,
          'name_in_use',
        );
      }

      if (authMode === 'bearer' && !body.bearerToken) {
        throw new ConflictError('A bearer credential is required for bearer authentication');
      }
      if (authMode !== 'bearer' && body.bearerToken) {
        throw new ConflictError('Bearer credentials are only valid with bearer authentication');
      }
      // Seal BEFORE the insert so a missing key aborts cleanly with nothing stored.
      const ciphertext = body.bearerToken ? sealCredential(body.bearerToken) : null;

      const integrationRow = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(integration)
          .values({
            organizationId: orgId,
            provider: 'mcp',
            pattern: 'connector',
            roles: ['work'],
            status: 'pending',
            config: { url: body.url, label: body.label, alias: body.alias, authMode },
            ...(ciphertext ? { connection: { credentialsRef: 'integration_credential' } } : {}),
            syncCadenceMinutes: null,
            createdBy: actorId,
          })
          .returning();
        /* v8 ignore next -- @preserve defensive: insert always returns a row */
        if (!row) throw new Error('integration insert returned no row');
        if (ciphertext) {
          await tx.insert(integrationCredential).values({
            organizationId: orgId,
            integrationId: row.id,
            ciphertext,
          });
        }
        return row;
      });

      // OAuth servers need a browser approval before the first health check. Public and
      // bearer-backed servers still receive the existing immediate live verification.
      const output =
        authMode === 'oauth' ? integrationRow : await verifyIntegration(integrationRow);
      return created(c, McpIntegrationOut, toMcpOut(output), null);
    },
  )
  .post(
    '/:id/authorize',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Start remote MCP OAuth approval',
      capability: 'manage',
      response: mcpAuthorizationOut,
      description:
        'Discover the remote MCP server’s OAuth configuration, prepare a PKCE authorization request, and return its browser approval URL. The official MCP client handles RFC 9728 discovery, CIMD, dynamic registration fallback, and resource indicators.',
    }),
    zParam(idParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const row = await loadMcpIntegration(orgId, id);
      const config = mcpConfig(row);
      if (config.authMode !== 'oauth')
        throw new ConflictError('This MCP server is not configured for OAuth');

      // `authUserId` (the Better Auth session's user id, distinct from `userId`/`actorId` above)
      // lets the callback softly bind this approval to the browser session that started it — see
      // its check in `integrations-mcp-oauth.ts` for why this is optional rather than required.
      const authUserId = c.get('session')?.user.id;
      const state = signConnectState({
        integrationId: row.id,
        orgId,
        userId: actorId,
        ...(authUserId ? { authUserId } : {}),
      });
      try {
        const begun = await beginMcpOAuthAuthorization({
          serverUrl: config.url,
          redirectUrl: mcpOAuthRedirectUrl(),
          ...(mcpOAuthClientMetadataUrl()
            ? { clientMetadataUrl: mcpOAuthClientMetadataUrl() }
            : {}),
          state,
        });
        const ciphertext = sealCredential(JSON.stringify(begun.credential));
        await db
          .insert(integrationCredential)
          .values({ organizationId: orgId, integrationId: row.id, ciphertext })
          .onConflictDoUpdate({
            target: integrationCredential.integrationId,
            set: { ciphertext },
          });
        return ok(c, mcpAuthorizationOut, { authorizationUrl: begun.authorizationUrl });
      } catch (cause) {
        await db
          .update(integration)
          .set({
            status: 'error',
            lastError:
              cause instanceof Error ? cause.message : 'MCP OAuth authorization could not start',
            lastErrorAt: new Date(),
          })
          .where(eq(integration.id, row.id));
        throw cause;
      }
    },
  )
  .patch(
    '/:id',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Update a remote MCP server connection',
      capability: 'manage',
      response: McpIntegrationOut,
      description:
        'Update the user-facing display name or tool prefix for an org-scoped MCP server. Tool prefixes remain unique within the workspace.',
    }),
    zParam(idParam),
    zJson(McpIntegrationUpdate),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const row = await loadMcpIntegration(orgId, id);
      const config = mcpConfig(row);
      if (body.alias && body.alias !== config.alias) {
        const peers = await db
          .select({ id: integration.id, config: integration.config })
          .from(integration)
          .where(and(eq(integration.organizationId, orgId), eq(integration.provider, 'mcp')));
        if (
          peers.some(
            (peer) => peer.id !== id && (peer.config as unknown as McpConfig).alias === body.alias,
          )
        ) {
          throw new ConflictError(
            `Alias "${body.alias}" is already in use in this workspace`,
            'name_in_use',
          );
        }
      }
      const updatedRows = await db
        .update(integration)
        .set({ config: { ...config, ...body } })
        .where(eq(integration.id, row.id))
        .returning();
      const updated = updatedRows[0];
      /* v8 ignore next -- @preserve loadMcpIntegration proved the row exists */
      if (!updated) throw new NotFoundError('Integration not found');
      return ok(c, McpIntegrationOut, toMcpOut(updated));
    },
  )
  .post(
    '/:id/verify',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Re-verify a remote MCP server',
      capability: 'manage',
      response: McpIntegrationOut,
      description: `Re-run the live \`tools/list\` health check against the org-scoped MCP integration and return the updated {@link McpIntegrationOut} — \`connected\` (with a fresh \`toolCount\`) or \`error\` + \`lastError\`. Use after fixing the remote server or rotating its credential. Requires \`manage\`. 404 for a missing/cross-tenant id.`,
    }),
    zParam(idParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const row = await loadMcpIntegration(orgId, id);
      const verified = await verifyIntegration(row);
      return ok(c, McpIntegrationOut, toMcpOut(verified));
    },
  )
  .delete(
    '/:id',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Disconnect a remote MCP server',
      capability: 'manage',
      response: z.object({ ok: z.literal(true) }),
      description: `Disconnect a remote MCP server and remove its stored credential. Running sessions keep results that already completed, but future sessions no longer receive this server's tools. Requires \`manage\`. An absent or inaccessible integration returns 404.`,
    }),
    zParam(idParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const row = await loadMcpIntegration(orgId, id);
      await db.delete(integration).where(eq(integration.id, row.id));
      return ok(c, z.object({ ok: z.literal(true) }), { ok: true });
    },
  );

export default router;
