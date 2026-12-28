/** Helper GraphQL wire types for the Linear integration client. */

/** One `{ id }` reference node as Linear returns for a related entity. */
export interface RawIdRef {
  readonly id: string;
}

/** A `{ nodes: [...] }` sub-connection (no pagination), e.g. an issue's labels. */
export interface RawNodeList<N> {
  readonly nodes?: readonly N[];
}

/** Cursor pagination metadata returned by Linear GraphQL connections. */
export interface RawPageInfo {
  readonly hasNextPage: boolean;
  readonly endCursor?: string;
}

/** A single relation edge returned inside a Linear issue's `relations` field. */
export interface RawIssueRelation {
  readonly id: string;
  readonly type: string;
  readonly relatedIssue: RawIdRef;
}

/** Pagination flag returned on nested Linear issue relation lists. */
export interface RawHasNextPageInfo {
  readonly hasNextPage: boolean;
}

/** Paginated list of Linear issue relations. */
export interface RawIssueRelations extends RawNodeList<RawIssueRelation> {
  readonly pageInfo?: RawHasNextPageInfo;
}

/** Error entry returned in a Linear GraphQL response envelope. */
export interface GraphQLError {
  readonly message: string;
}
