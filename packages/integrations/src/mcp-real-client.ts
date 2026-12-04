/**
 * `@docket/integrations` — real MCP SDK client connection and resource/tool adapters.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js';

import { MCP_UI_EXTENSION } from './contracts/mcp-apps';
import { decodeUiResourceHtml, isRenderableUiResource } from './mcp-apps-host';
import { mcpSafeFetch } from './mcp-network';
import {
  MCP_UI_CLIENT_CAPABILITY,
  flatten,
  normalizeMcpAppPresentation,
  readUiResourceMeta,
  uiMetaSpread,
  type McpEndpoint,
  type McpOpenOptions,
  type RemoteMcpServerInfo,
  type RemoteMcpSession,
  type RemoteToolDescriptor,
  type RemoteToolPresentationContext,
  type RemoteUiResource,
} from './mcp-connector';

function declaresUiResourceMeta(meta: unknown): boolean {
  return (
    typeof meta === 'object' &&
    meta !== null &&
    ['ui', MCP_UI_EXTENSION].some((key) => Object.hasOwn(meta, key))
  );
}

function mapListedTools(tools: ListToolsResult['tools']): readonly RemoteToolDescriptor[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? tool.name,
    inputSchema: tool.inputSchema,
    ...uiMetaSpread(tool._meta),
    ...(tool.annotations
      ? {
          annotations: {
            ...(tool.annotations.readOnlyHint !== undefined
              ? { readOnlyHint: tool.annotations.readOnlyHint }
              : {}),
            ...(tool.annotations.destructiveHint !== undefined
              ? { destructiveHint: tool.annotations.destructiveHint }
              : {}),
            ...(tool.annotations.openWorldHint !== undefined
              ? { openWorldHint: tool.annotations.openWorldHint }
              : {}),
          },
        }
      : {}),
  }));
}

function decodeUiContentItem(
  item: Parameters<typeof decodeUiResourceHtml>[0] & {
    readonly uri?: unknown;
    readonly mimeType?: unknown;
    readonly _meta?: unknown;
  },
  fallbackUri: string,
): RemoteUiResource | null {
  const text = decodeUiResourceHtml(item);
  if (text === null) return null;
  const mimeType = typeof item.mimeType === 'string' ? item.mimeType : '';
  const meta = readUiResourceMeta(item._meta);
  if (declaresUiResourceMeta(item._meta) && meta === null) return null;
  const resolvedUri = typeof item.uri === 'string' ? item.uri : fallbackUri;
  const candidate = { uri: resolvedUri, mimeType, text, ...(meta ? { meta } : {}) };
  return isRenderableUiResource(candidate) ? candidate : null;
}

/**
 * Read a UI resource from a connected MCP server.
 *
 * @param client - The connected MCP client.
 * @param uri - The resource to read.
 * @returns The first renderable item the server returned, or `null` when it returned none.
 */
export async function readUiResourceFromClient(
  client: Client,
  uri: string,
): Promise<RemoteUiResource | null> {
  const read = await client.readResource({ uri });
  for (const item of read.contents) {
    const resource = decodeUiContentItem(item, uri);
    if (resource) return resource;
  }
  return null;
}

/**
 * Connect an outbound MCP SDK client over Streamable HTTP and build a {@link RemoteMcpSession}.
 */
/* v8 ignore start -- live network edge */
export async function connectRealMcpClient(
  endpoint: McpEndpoint,
  options?: McpOpenOptions,
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    fetch: mcpSafeFetch,
    ...(endpoint.bearerToken
      ? { requestInit: { headers: { authorization: `Bearer ${endpoint.bearerToken}` } } }
      : {}),
  });
  const client = new Client(
    { name: 'docket-athena', version: '1.0.0' },
    // Declaring the MCP Apps extension is what makes a server register its UI-enabled tools
    // rather than their text-only fallbacks; caller options may add elicitation capabilities.
    {
      capabilities: {
        ...options?.capabilities,
        extensions: {
          [MCP_UI_EXTENSION]: MCP_UI_CLIENT_CAPABILITY,
          ...options?.capabilities?.extensions,
        },
      },
    },
  );
  options?.configureClient?.(client);
  // The SDK's own `sessionId?: string` on `Transport` and `get sessionId(): string | undefined`
  // on `StreamableHTTPClientTransport` are incompatible under exactOptionalPropertyTypes; both
  // types come from the vendor package, so the mismatch is cast away here.
  await client.connect(transport as Transport);
  return client;
}

/** Build the {@link RemoteMcpSession} facade over a connected client and UI resource reader. */
export function buildRealMcpSession(
  client: Client,
  endpoint: McpEndpoint,
  readUiResource: (uri: string) => Promise<RemoteUiResource | null>,
): RemoteMcpSession {
  const serverInfo = client.getServerVersion();
  let listedTools: readonly RemoteToolDescriptor[] | null = null;
  const listTools = async (): Promise<readonly RemoteToolDescriptor[]> => {
    if (listedTools) return listedTools;
    listedTools = mapListedTools((await client.listTools()).tools);
    return listedTools;
  };
  return {
    serverInfo: (): RemoteMcpServerInfo => ({
      name: serverInfo?.name ?? new URL(endpoint.url).hostname,
      ...(serverInfo?.title ? { title: serverInfo.title } : {}),
    }),
    listTools,
    callTool: async (
      name: string,
      input: unknown,
      presentationContext?: RemoteToolPresentationContext,
    ) => {
      const result = (await client.callTool({
        name,
        arguments: (input ?? {}) as Record<string, unknown>,
      })) as CallToolResult;
      const flattened = flatten(result);
      if (!presentationContext) return flattened;
      const tool = (await listTools()).find((candidate) => candidate.name === name);
      const resourceUri = tool?.ui?.resourceUri;
      const resource = resourceUri ? await readUiResource(resourceUri).catch(() => null) : null;
      const presentation = tool
        ? normalizeMcpAppPresentation({
            context: presentationContext,
            tool,
            arguments: input ?? {},
            result,
            resource,
          })
        : undefined;
      return {
        ...flattened,
        ...(presentation ? { presentation } : {}),
        ...(resourceUri && !presentation ? { presentationUnavailable: true } : {}),
      };
    },
    callToolRaw: async (name: string, input: unknown): Promise<Record<string, unknown>> =>
      await client.callTool({ name, arguments: (input ?? {}) as Record<string, unknown> }),
    readUiResource,
    close: async () => {
      await client.close();
    },
  };
}
/* v8 ignore stop */
