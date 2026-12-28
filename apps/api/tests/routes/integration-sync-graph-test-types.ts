/** Helper types for `integration-sync-graph.test.ts`. */

/** Connection metadata returned on an integration state response. */
export interface IntegrationConnectionRes {
  account?: string;
  externalWorkspaceId?: string;
  externalWorkspaceSlug?: string;
  externalWorkspaceName?: string;
}
