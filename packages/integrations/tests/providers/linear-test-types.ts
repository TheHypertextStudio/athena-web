/** Helper types for `packages/integrations/tests/providers/linear.test.ts`. */

/** Parsed JSON GraphQL request body recorded by the fake HTTP client. */
export interface RecordedCallBody {
  readonly query: string;
  readonly variables?: Record<string, unknown>;
}

/** One recorded HTTP call: the URL and the parsed JSON request body. */
export interface RecordedCall {
  readonly url: string;
  readonly body: RecordedCallBody;
}
