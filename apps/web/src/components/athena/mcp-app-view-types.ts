import type { McpAppResource } from '@docket/integrations/mcp-apps';
import type { McpUiUpdateModelContextParams } from '@docket/integrations/mcp-apps-contract';

/** Tool call metadata delivered alongside an MCP App widget result. */
export interface McpAppToolCall {
  readonly name: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
}

/** Props for the MCP Apps sandbox host component. */
export interface McpAppViewProps {
  /** Stable identity for the originating connection and persisted/manual presentation instance. */
  readonly instanceId: string;
  /** The `ui://` document to render, as the connected server served it. */
  readonly resource: McpAppResource;
  /** The tool call that produced it. */
  readonly tool: McpAppToolCall;
  /** The tool's result, delivered to the view once it finishes its handshake. */
  readonly result: Readonly<Record<string, unknown>>;
  /** Human-readable name of the server the widget came from, shown on the frame's chrome. */
  readonly serverName: string;
  /** Run a tool the widget asked for. Rejecting refuses the call. */
  readonly onCallTool: (
    name: string,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<Readonly<Record<string, unknown>>>;
  /** Post a message the widget composed into the conversation. */
  readonly onMessage?: (text: string) => Promise<boolean> | boolean;
  /**
   * Record the widget's `ui/update-model-context` for the conversation's next turn.
   *
   * @remarks
   * Only durable cards can honour this — the context is stored on the activity row the card
   * lives on — so a manually launched widget with no activity simply does not receive the
   * capability, which the bridge advertises only when this prop is present.
   */
  readonly onUpdateModelContext?: (
    params: McpUiUpdateModelContextParams,
  ) => Promise<boolean> | boolean;
  /** Explicit API origin for the sandbox; required by the Workers runtime. */
  readonly sandboxOrigin?: string;
}
