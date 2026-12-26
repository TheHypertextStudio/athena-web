/**
 * `domain packages` — Remote MCP server integration DTOs.
 */
import { z } from 'zod';

import { OrganizationId } from '@docket/identity-access/ids';
import { IntegrationId } from '../ids';
import { IntegrationStatus } from './integration-status';

/** Body for connecting a remote MCP server as an org integration. */
export const McpIntegrationCreate = z
  .object({
    url: z
      .url()
      .describe('The remote MCP server URL (Streamable HTTP). Health-checked on connect.'),
    label: z.string().min(1).max(80).describe('Human-readable display name (e.g. "Sunsama").'),
    alias: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,20}$/)
      .describe(
        "The tool namespace: the agent sees this server's tools as `<alias>__<name>`. Lowercase alnum/underscore, 2–21 chars, unique per org. `__` cannot occur inside an alias, so namespaced names never collide with Docket tools.",
      ),
    bearerToken: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Bearer credential the org holds for this server; sealed (AES-256-GCM) at rest, never returned, never a caller token (no passthrough).',
      ),
    authMode: z
      .enum(['oauth', 'bearer', 'none'])
      .optional()
      .describe(
        'Authentication method. Omit for OAuth unless this legacy request supplies bearerToken; bearer is an advanced org-held credential fallback; none is for public MCP servers.',
      ),
  })
  .meta({ id: 'McpIntegrationCreate', description: 'Connect a remote MCP server.' });
/** Validated MCP-integration create body. */
export type McpIntegrationCreate = z.infer<typeof McpIntegrationCreate>;

/** Editable display attributes for a connected remote MCP server. */
export const McpIntegrationUpdate = McpIntegrationCreate.pick({
  label: true,
  alias: true,
})
  .partial()
  .meta({ id: 'McpIntegrationUpdate', description: 'Edit a remote MCP server connection.' });
/** Validated MCP-integration update body. */
export type McpIntegrationUpdate = z.infer<typeof McpIntegrationUpdate>;

/** A connected remote MCP server (never includes the credential). */
export const McpIntegrationOut = z
  .object({
    id: IntegrationId.describe('The stable identifier for this integration.'),
    organizationId: OrganizationId.describe('The owning organization.'),
    url: z.string().describe('The remote MCP server URL.'),
    label: z.string().describe('Display name.'),
    alias: z.string().describe('The tool namespace (`<alias>__<name>`).'),
    authMode: z
      .enum(['oauth', 'bearer', 'none'])
      .describe('Authentication method for this server.'),
    status: IntegrationStatus.describe(
      'Connection health: only a live `tools/list` promotes to `connected`.',
    ),
    toolCount: z
      .number()
      .int()
      .nullable()
      .describe('Tools advertised at the last successful check; null when never verified.'),
    lastError: z.string().nullable().describe('Why the last check failed; null when healthy.'),
    createdAt: z.string().describe('ISO-8601 timestamp the server was connected.'),
    oauthScope: z
      .string()
      .nullable()
      .describe(
        'The scope actually granted by the remote server on its last OAuth approval (comma/space-separated, provider-defined); null for a `bearer`/`none` connector or before the first OAuth approval completes. Visibility only — Docket does not request or enforce a specific scope, since arbitrary remote MCP servers define their own scope vocabulary.',
      ),
  })
  .meta({ id: 'McpIntegrationOut', description: 'A connected remote MCP server.' });
/** MCP-integration representation value. */
export type McpIntegrationOut = z.infer<typeof McpIntegrationOut>;
