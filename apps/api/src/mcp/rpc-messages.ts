/** Reads the JSON-RPC messages in an MCP post before any MCP server exists to handle them. */

/** One JSON-RPC message as it arrives, with nothing about it checked yet. */
export interface JsonRpcMessageBody {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
}

/**
 * Return a normalized array of JSON-RPC messages from a parsed body.
 *
 * @param body - The parsed request body: one message or a batch.
 * @returns Every object in the body, in order.
 */
export function rpcMessages(body: unknown): readonly JsonRpcMessageBody[] {
  const messages = Array.isArray(body) ? body : [body];
  return messages.filter(
    (message): message is JsonRpcMessageBody => typeof message === 'object' && message !== null,
  );
}

/**
 * Whether a body holds only client notifications, which get no answer.
 *
 * @remarks
 * Docket acts on no notification except `notifications/cancelled`, which the handler reads first.
 * The rest can be accepted without building an MCP server.
 *
 * @param body - The parsed request body: one message or a batch.
 * @returns True when there is at least one message and every one is a notification.
 */
export function isNotificationOnly(body: unknown): boolean {
  const messages = rpcMessages(body);
  return (
    messages.length > 0 &&
    messages.every(
      (message) =>
        message.jsonrpc === '2.0' &&
        message.id === undefined &&
        typeof message.method === 'string' &&
        message.method.startsWith('notifications/'),
    )
  );
}
