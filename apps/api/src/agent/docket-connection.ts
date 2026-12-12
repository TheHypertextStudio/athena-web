/**
 * The toolbox connection key for Docket's own in-process tools.
 *
 * @remarks
 * Kept apart from `toolbox.ts` so that readers of stored tool calls, such as the proposal queue,
 * can name the connection without loading the MCP server and everything it registers.
 */
export const DOCKET_CONNECTION = 'docket';
