/** Shared structural types for the MCP Apps compatibility host. */
import type { McpUiResourceMeta } from '@modelcontextprotocol/ext-apps/app-bridge';
import type { ContentBlock } from '@modelcontextprotocol/sdk/types.js';

/** JSON-RPC error object attached to a response message. */
export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

/** The `CallToolResult` shape the host relays to a view. */
export interface HostToolResult {
  readonly content?: readonly ContentBlock[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
  readonly [key: string]: unknown;
}

/** Tool schema definition relayed alongside an MCP app invocation. */
export interface McpAppToolDefinition {
  readonly name: string;
  readonly [key: string]: unknown;
}

/** Host identity reported in an MCP app `ui/initialize` result. */
export interface McpAppHostInfo {
  readonly name: string;
  readonly version: string;
}

/** A JSON-RPC id as it may appear on the wire. */
export type JsonRpcId = string | number;

/**
 * A read-only view of a JSON-RPC message travelling across the compatibility facade.
 *
 * @remarks
 * Runtime parsing remains owned by the SDK's `JSONRPCMessageSchema`. Optional fields here let
 * adapters inspect a recording containing requests, notifications, and responses without
 * repeatedly narrowing the official discriminated union.
 */
export interface JsonRpcMessage {
  readonly jsonrpc: '2.0';
  readonly id?: JsonRpcId | undefined;
  readonly method?: string | undefined;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: JsonRpcError | undefined;
}

/** A UI resource the host has fetched and is about to render. */
export interface McpAppResource {
  /** The `ui://` uri the tool pointed at. */
  readonly uri: string;
  /** Must be `MCP_UI_MIME_TYPE` for this revision of the extension. */
  readonly mimeType: string;
  /** The HTML document. */
  readonly text: string;
  /** The resource's own `_meta.ui`, carrying its CSP and permission declarations. */
  readonly meta?: McpUiResourceMeta;
}

/** Rendered dimensions reported by an MCP app view. */
export interface McpAppViewSize {
  width?: number;
  height?: number;
}
